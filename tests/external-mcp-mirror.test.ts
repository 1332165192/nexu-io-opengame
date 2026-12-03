import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkspaceStore } from '../workspace.ts';
import { Phase1Service } from '../phase1.ts';
import { gameProjectsFor } from '../game-projects.ts';
import { superAgentConversations } from '../gateway/super-agent.ts';
import { identifyHost, superAgentHostContext } from '../tracking/host.ts';
import { describeExternalMcpOrigin } from '../shared/external-mcp-origin.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

test('external MCP game mutations record provenance, surface in externalTasks, deduplicate on takeover, and isolate Studio chats', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opengame-ext-mirror-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => 'http://127.0.0.1:4174',
  });
  const games = gameProjectsFor(dir, repoRoot);
  const superAgent = superAgentConversations(store);

  // 1. External MCP (Antigravity) creates and updates a game -> records mcpOrigin and surfaces in externalTasks.
  const antigravityHost = identifyHost({ name: 'antigravity', version: '2.1.0' });
  const createdExt: any = await phase1.callKernel(
    'opendesign_project_write',
    {
      action: 'create',
      studio: 'game',
      title: 'Desk Escape',
      params: { prompt: 'Portrait stealth office mini-game', orientation: 'portrait' },
    },
    antigravityHost,
    { channel: 'mcp', mcpChannel: 'mcp_stdio', callerSurface: 'external_mcp' },
  );
  const extGameId = createdExt.id ?? createdExt.game?.id;
  assert.ok(extGameId);

  await phase1.callKernel(
    'opendesign_project_write',
    { action: 'set_status', studio: 'game', projectId: extGameId, status: 'ready' },
    antigravityHost,
    { channel: 'mcp', mcpChannel: 'mcp_stdio', callerSurface: 'external_mcp' },
  );

  const extCard = await games.get(extGameId);
  assert.equal(extCard.mcpOrigin?.hostAgent, 'antigravity');
  assert.equal(extCard.mcpOrigin?.clientName, 'antigravity');
  assert.equal(extCard.mcpOrigin?.lastAction, 'status_updated');
  assert.deepEqual(describeExternalMcpOrigin(extCard.mcpOrigin), {
    brandId: 'antigravity',
    label: 'Antigravity',
    isKnownMcp: true,
  });

  // 2. Studio Super Agent creating a game must NOT stamp mcpOrigin or surface in externalTasks even after chat deletion.
  const createdStudio: any = await phase1.callKernel(
    'opendesign_project_write',
    {
      action: 'create',
      studio: 'game',
      title: 'Native Studio Game',
      params: { prompt: 'Built inside OpenDesign Super Agent' },
    },
    superAgentHostContext('codex'),
    { channel: 'mcp', mcpChannel: 'mcp_http', callerSurface: 'studio_super_agent' },
  );
  const studioGameId = createdStudio.id ?? createdStudio.game?.id;
  await games.status(studioGameId, 'ready');
  const studioCard = await games.get(studioGameId);
  assert.equal(studioCard.mcpOrigin, undefined);

  const studioChat = await superAgent.create({
    title: 'Native Studio Game',
    intent: 'game',
    initialArtifact: {
      id: `game:${studioGameId}`,
      kind: 'game-project',
      projectId: studioGameId,
      title: 'Native Studio Game',
      url: `/api/games/${studioGameId}/play/index.html`,
    },
  });
  await superAgent.remove(studioChat.id);

  // 3. Legacy pre-upgrade unlinked ready game (no mcpOrigin, no studio marker) surfaces in externalTasks; untouched draft does not.
  const legacyReady = await games.create({ prompt: 'Legacy Ready MCP Game', genre: 'casual', style: null, setting: null, multiplayer: false });
  await games.status(legacyReady.game.id, 'ready');
  const untouchedDraft = await games.create({ prompt: 'Abandoned Blank Draft', genre: 'casual', style: null, setting: null, multiplayer: false });

  // 4. Remixing an external MCP game must NOT inherit mcpOrigin onto the new copy.
  const remixed = await games.remix(extGameId);
  await games.markStudioOrigin(remixed.game.id);
  const remixedCard = await games.get(remixed.game.id);
  assert.equal(remixedCard.mcpOrigin, undefined);

  const listing1 = await superAgent.listWithExternal();
  const listedIds1 = listing1.externalTasks.map(item => item.projectId);
  assert.ok(listedIds1.includes(extGameId), 'explicit external MCP game should appear in externalTasks');
  assert.ok(listedIds1.includes(legacyReady.game.id), 'legacy unlinked ready game should appear in externalTasks');
  assert.ok(!listedIds1.includes(studioGameId), 'Studio-originated game must not appear in externalTasks');
  assert.ok(!listedIds1.includes(untouchedDraft.game.id), 'untouched draft must not appear in externalTasks');
  assert.ok(!listedIds1.includes(remixed.game.id), 'Studio remix must not inherit external MCP mirror status');

  // 5. Dismissing hides from Tasks without deleting the game; fresh external MCP touch unhides it.
  assert.equal(await games.setSidebarHidden(extGameId, true), true);
  const listingHidden = await superAgent.listWithExternal();
  assert.ok(!listingHidden.externalTasks.some(item => item.projectId === extGameId));
  assert.equal((await games.get(extGameId)).id, extGameId);

  await phase1.callKernel(
    'opendesign_present',
    { target: 'artifact', studio: 'game', projectId: extGameId },
    antigravityHost,
    { channel: 'mcp', mcpChannel: 'mcp_stdio', callerSurface: 'external_mcp' },
  );
  const listingUnhidden = await superAgent.listWithExternal();
  const reappeared = listingUnhidden.externalTasks.find(item => item.projectId === extGameId);
  assert.ok(reappeared);
  assert.equal(reappeared.origin?.lastAction, 'presented');

  // 6. Explicit takeover creates a local Super Agent chat and deduplicates the game out of externalTasks immediately.
  const handoffChat = await superAgent.create({
    title: 'Desk Escape',
    intent: 'game',
    initialArtifact: {
      id: `game:${extGameId}`,
      kind: 'game-project',
      projectId: extGameId,
      title: 'Desk Escape',
      url: `/api/games/${extGameId}/play/index.html`,
    },
    externalHandoff: {
      studio: 'game',
      projectId: extGameId,
      title: 'Desk Escape',
      origin: reappeared.origin,
      handedOffAt: Date.now(),
    },
  });
  assert.equal(handoffChat.externalHandoff?.projectId, extGameId);
  assert.equal(handoffChat.projectKind, 'game');

  const listingAfterTakeover = await superAgent.listWithExternal();
  assert.ok(listingAfterTakeover.conversations.some(item => item.id === handoffChat.id));
  assert.ok(!listingAfterTakeover.externalTasks.some(item => item.projectId === extGameId));
});
