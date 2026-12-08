import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/server';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { webPublishFor } from '../gateway/web-publish.ts';
import { startServer } from '../server.ts';
import { LocalPublishApprovalStore, PublishApprovals, type PublishIntent } from '../shared/publish-approval.ts';
import { fixture } from './fixtures.ts';
import { submitPublishApproval } from './publish-approval-fixture.ts';

const intent: PublishIntent = {
  user: 'owner', workspace: 'workspace', action: 'deploy', kind: 'game', project: 'project',
  parameters: { filePath: 'index.html', mode: 'new_link' },
};

test('Publish approvals are scoped, expire, and can be consumed by only one caller', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const origin = 'http://localhost:4173';
  const approvals = new PublishApprovals(new LocalPublishApprovalStore());
  const pending = (await approvals.require(origin, intent))!;
  assert.equal(await approvals.decide(pending.approvalId, { ...intent, user: 'different-user' }, true), false);
  assert.equal(await approvals.decide(pending.approvalId, intent, true), true);
  assert.equal(await approvals.decide(pending.approvalId, intent, true), false);

  for (const changed of [
    { ...intent, user: 'different-user' },
    { ...intent, workspace: 'different-workspace' },
    { ...intent, project: 'different-project' },
    { ...intent, action: 'unpublish' as const },
    { ...intent, parameters: { ...intent.parameters, filePath: 'other.html' } },
  ]) {
    assert.equal((await approvals.require(origin, changed, pending.approvalId))?.code, 'PUBLISH_APPROVAL_REQUIRED');
  }

  const attempts = await Promise.all([
    approvals.require(origin, intent, pending.approvalId),
    approvals.require(origin, intent, pending.approvalId),
  ]);
  assert.equal(attempts.filter(result => result === undefined).length, 1);
  const unused = (await approvals.require(origin, intent, randomUUID()))!;
  assert.equal(await approvals.decide(unused.approvalId, intent, true), true);
  t.mock.timers.tick(5 * 60_000);
  assert.equal(await approvals.read(unused.approvalId, intent), undefined);
  assert.equal((await approvals.require(origin, intent, unused.approvalId))?.code, 'PUBLISH_APPROVAL_REQUIRED');
});

test('Modern MCP elicits a Studio decision before dispatching public link changes', () => fixture(async store => {
  const service = webPublishFor(store.directory, {
    async readLocalSessionState() { return { identity: 'local-user', signedIn: true }; },
    async isSignedIn() { return true; },
    async listWorkspaces() { assert.fail('Unexpected OpenDesign request'); },
    async runWithEnv() { assert.fail('Unexpected OpenDesign request'); },
  });
  let changes = 0;
  let userConfirms = false;
  const running = await startServer(store, 0, { editor: false, confirmPublish: async () => userConfirms });
  const origin = `http://127.0.0.1:${(running.server.address() as { port: number }).port}`;
  const { token } = await mcpHttpFor(store).tokenStore.create('Publish approval test', 'admin', origin + '/mcp');
  const args = { target: 'cloud_web', studio: 'game', projectId: 'community-example', action: 'publish',
    params: { embedUrl: 'https://example.test/game/', title: '<img src=x>' } };
  service.publish = async () => {
    changes += 1;
    return { url: 'https://example.test/public', publication: {} as any, deployment: {} as any, updated: false };
  };
  const call = async (extra: Record<string, unknown> = {}, supportsUrl = true) => {
    const version = '2026-07-28';
    const response = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'Mcp-Protocol-Version': version, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'opendesign_publish',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', method: 'tools/call', id: 1,
        params: {
          name: 'opendesign_publish', arguments: args, ...extra,
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: version,
            [CLIENT_INFO_META_KEY]: { name: 'approval-test', version: '1.0.0' },
            [CLIENT_CAPABILITIES_META_KEY]: supportsUrl ? { elicitation: { url: {} } } : {},
          },
        },
      }),
    });
    assert.equal(response.status, 200);
    const reply = await response.json();
    assert.ok(reply.result, JSON.stringify(reply));
    return reply.result;
  };
  try {
    const pending = await call();
    assert.equal(pending.resultType, 'input_required');
    const url = pending.inputRequests.publish_approval.params.url;
    assert.equal(pending.inputRequests.publish_approval.params.mode, 'url');
    assert.equal(changes, 0);
    const legacy = await call({}, false);
    assert.equal(legacy.isError, true);
    assert.equal(legacy.structuredContent.code, 'PUBLISH_APPROVAL_REQUIRED');
    const early = { requestState: pending.requestState, inputResponses: { publish_approval: { action: 'accept' } } };
    assert.equal((await call(early)).requestState, pending.requestState);
    assert.equal(changes, 0);

    const page = await fetch(url);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.match(await page.text(), /&lt;img src=x&gt;/);
    assert.equal((await fetch(url, { method: 'POST', headers: { Origin: origin }, body: 'decision=approve' })).status, 403);
    assert.equal((await submitPublishApproval(legacy.structuredContent.approvalUrl, 'decline')).status, 200);
    assert.equal((await fetch(legacy.structuredContent.approvalUrl)).status, 404);
    assert.equal((await submitPublishApproval(url)).status, 403);
    assert.equal(changes, 0);
    userConfirms = true;
    assert.equal((await submitPublishApproval(url)).status, 200);
    assert.equal((await call(early)).structuredContent.url, 'https://example.test/public');
    assert.equal(changes, 1);
    assert.equal((await call(early)).resultType, 'input_required');
    assert.equal(changes, 1);
  } finally {
    await running.close();
  }
}));
