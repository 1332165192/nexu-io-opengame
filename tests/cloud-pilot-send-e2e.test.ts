// End-to-end check of a cloud turn sent to Pilot (OPEND-5966): the conversation service receives the
// message, session management (OPEND-5965) creates the Pilot session, and the real Pilot SDK client sends
// the input to a local stand-in that speaks Pilot's HTTP protocol.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gameProjectsFor } from '../game-projects.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { PILOT_RUNTIME_ID } from '../shared/agent-runtimes.ts';
import { fixture } from './fixtures.ts';

type Received = { sessionId: string; requestId: string; text: string; recordOnDisk: any };
type Created = { requestId: string; modelProvider: string; modelId: string; instructions: string };

/** Pilot's HTTP protocol, reduced to the calls a send makes. */
function startPilot(readRecord: () => Promise<any>) {
  const sessions = new Map<string, Map<string, string>>();
  const created = new Map<string, Created & { sessionId: string }>();
  const received: Received[] = [];
  const reply = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://pilot.test');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return reply(res, 200, { models: [{ provider: 'vela', id: 'claude-haiku-5.5', label: 'Claude Haiku', default: true }] });
    }
    if (req.method === 'POST' && url.pathname === '/v1/sessions') {
      const body = await readBody(req) as Created;
      let session = created.get(body.requestId);
      if (!session) {
        session = { ...body, sessionId: `s-${created.size + 1}` };
        created.set(body.requestId, session);
        sessions.set(session.sessionId, new Map());
      }
      return reply(res, 200, { sessionId: session.sessionId });
    }
    const match = /^\/v1\/sessions\/([^/]+)\/inputs$/.exec(url.pathname);
    const inputs = match ? sessions.get(decodeURIComponent(match[1])) : undefined;
    if (!match || !inputs) return reply(res, 404, { error: { code: 'not_found' } });
    const sessionId = decodeURIComponent(match[1]);
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (typeof body.text !== 'string' || body.text.includes('\0')) return reply(res, 400, { error: { code: 'invalid_request' } });
      received.push({ sessionId, requestId: body.requestId, text: body.text, recordOnDisk: await readRecord() });
      if (!inputs.has(body.requestId)) inputs.set(body.requestId, body.text);
      return reply(res, 200, { commandId: `cmd-${body.requestId}` });
    }
    const requestId = url.searchParams.get('requestId') ?? '';
    if (!inputs.has(requestId)) return reply(res, 404, { error: { code: 'not_found' } });
    return reply(res, 200, { requestId, state: 'completed', finalCursor: '1', reason: null });
  });
  return { server, sessions, created, received };
}

test('cloud turn: the message reaches Pilot once, with game facts, after the send ID is on disk', () => fixture(async store => {
  const saved = { ...process.env };
  let chatFile = '';
  const pilot = startPilot(async () => JSON.parse(await readFile(chatFile, 'utf8')));
  await new Promise<void>(resolve => pilot.server.listen(0, '127.0.0.1', resolve));
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    process.env.PILOT_URLS = `http://127.0.0.1:${(pilot.server.address() as AddressInfo).port}`;
    process.env.PILOT_TICKET = 'test-ticket';

    const { game: { id: gameId } } = await gameProjectsFor(store.directory).create({ prompt: 'A space runner through an asteroid field', multiplayer: false });
    const service = new SuperAgentConversations(store);
    const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('not used'); } } as any;

    const chat = await service.create({ engine: 'codex', permissionMode: 'on-request' });
    chatFile = await service.file(chat.id);
    const input = {
      requestId: 'req-1',
      text: 'Make the ship faster',
      hiddenInstructions: 'Call openmotion_game_get before editing.',
      attachments: [{ id: gameId, kind: 'game-project' as const, title: 'Game' }],
    };
    await service.start(chat.id, input, runtime);
    const done = await service.waitForChat(chat.id);

    assert.equal(done.runtimeId, PILOT_RUNTIME_ID);
    assert.equal(pilot.created.size, 1, 'one Pilot session for the conversation');
    assert.equal(done.threadId, 's-1');
    assert.equal(done.remote?.session?.gameId, gameId);
    assert.equal(done.state, 'idle', done.error);
    assert.equal(done.remote?.activeInput, undefined, 'cleared once Pilot finished the input');
    assert.equal(pilot.received.length, 1);
    const [sent] = pilot.received;
    assert.equal(sent.requestId, `og-turn:${chat.id}:req-1`);
    assert.equal(sent.sessionId, 's-1');
    assert.equal(sent.recordOnDisk.remote?.activeInput?.requestId, sent.requestId, 'the send ID was on disk before Pilot got the input');
    assert.ok(sent.text.startsWith('Make the ship faster\n\n<openmotion-game-context>'));
    assert.match(sent.text, /"title": "A space runner through an asteroid field"/);
    assert.doesNotMatch(sent.text, /openmotion_game_get|openmotion-task-instructions|Task project directory/);

    // The browser resending the same request does not reach Pilot again.
    await service.start(chat.id, input, runtime);
    await service.waitForChat(chat.id);
    assert.equal(pilot.received.length, 1);
    assert.equal(pilot.sessions.get('s-1')?.size, 1);

    // The next message goes to the same session, without the earlier-conversation summary.
    await service.start(chat.id, { requestId: 'req-2', text: 'Add a boss wave' }, runtime);
    const second = await service.waitForChat(chat.id);
    assert.equal(second.state, 'idle', second.error);
    assert.equal(pilot.created.size, 1);
    assert.deepEqual(pilot.received.map(item => [item.sessionId, item.requestId]), [
      ['s-1', `og-turn:${chat.id}:req-1`],
      ['s-1', `og-turn:${chat.id}:req-2`],
    ]);
    assert.ok(pilot.received[1].text.startsWith('Add a boss wave\n\n<openmotion-game-context>'));
    assert.doesNotMatch(pilot.received[1].text, /openmotion-compacted-history/);
  } finally {
    process.env = saved;
    await new Promise<void>(resolve => pilot.server.close(() => resolve()));
  }
}));
