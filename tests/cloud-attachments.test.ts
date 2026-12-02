// Conversation attachments for the cloud Agent (OPEND-6095): uploads and annotation screenshots are stored in
// Shelf, and each cloud turn hands Pilot an attachment list built from what the server stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ShelfError } from '@powerformer-internal/shelf-sdk';
import { gameProjectsFor } from '../game-projects.ts';
import {
  PILOT_ATTACHMENTS_MAX_BYTES,
  PILOT_ATTACHMENT_MESSAGES,
  attachedGameId,
  pilotAttachments,
  type PilotAttachmentSources,
} from '../gateway/cloud/pilot/attachments.ts';
import { CloudTurnError } from '../gateway/cloud/pilot/models.ts';
import { ATTACHMENT_MESSAGES, attachmentProjectRequestId, shelfAttachmentStore } from '../gateway/cloud/shelf/attachments.ts';
import { setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { collectWorkspaceResources } from '../gateway/super-agent-resources.ts';
import { SuperAgentConversations, uploadRelativePath } from '../gateway/super-agent.ts';
import type { SuperAgentResourceAttachment } from '../shared/super-agent.ts';
import { fixture } from './fixtures.ts';

/** A Shelf stand-in: projects deduplicated by create request ID, files by project and path. */
function fakeShelf(options: { full?: boolean } = {}) {
  const projects = new Map<string, string>();
  const files = new Map<string, Uint8Array>();
  const creates: string[] = [];
  const key = (projectId: string, path: string) => `${projectId}:${path}`;
  const client = {
    async createProject(input: { requestId: string }) {
      creates.push(input.requestId);
      let projectId = projects.get(input.requestId);
      if (!projectId) {
        projectId = `p-${projects.size + 1}`;
        projects.set(input.requestId, projectId);
      }
      return { projectId, revision: '1' };
    },
    async commit(input: { projectId: string; puts?: { path: string; body: Uint8Array | string }[] }) {
      if (options.full) throw new ShelfError('too_large', 'Project quota exceeded', { status: 413 });
      for (const put of input.puts ?? []) {
        files.set(key(input.projectId, put.path), typeof put.body === 'string' ? new TextEncoder().encode(put.body) : put.body);
      }
      return { revision: String(files.size), files: [] };
    },
    async read(input: { projectId: string; path: string }) {
      const body = files.get(key(input.projectId, input.path));
      if (!body) throw new ShelfError('not_found', 'No such file', { status: 404 });
      return { status: 'ok', body, revision: '1', etag: 'e' };
    },
    async stat(input: { projectId: string; path: string }) {
      return files.has(key(input.projectId, input.path)) ? { path: input.path, size: 1, etag: 'e' } : null;
    },
  } as unknown as ShelfClient;
  return { client, files, creates, has: (projectId: string, path: string) => files.has(key(projectId, path)) };
}

test('an upload keeps its folder path; .. and empty segments are not kept', () => {
  assert.equal(uploadRelativePath(undefined, 'a.png'), 'a.png');
  assert.equal(uploadRelativePath('levels/one/a.png', 'a.png'), 'levels/one/a.png');
  assert.equal(uploadRelativePath('levels\\two//./a.png', 'a.png'), 'levels/two/a.png');
  assert.throws(() => uploadRelativePath('../secret/a.png', 'a.png'), { message: ATTACHMENT_MESSAGES.invalidPath });
});

test('the Shelf store writes each file under its own ID in one workspace project and reads it back', () => fixture(async store => {
  const shelf = fakeShelf();
  const attachments = shelfAttachmentStore({ client: shelf.client, store, root: `${store.directory}/super-agent`, workspaceKey: 'ws-1' });
  const one = await attachments.write({ kind: 'upload', id: 'u-1', name: 'x.txt', relativePath: 'a/x.txt' }, Buffer.from('first'), 'text/plain');
  const two = await attachments.write({ kind: 'upload', id: 'u-2', name: 'x.txt', relativePath: 'b/x.txt' }, Buffer.from('second'), 'text/plain');
  assert.deepEqual(one.shelf, { projectId: 'p-1', path: 'u-1/a/x.txt' });
  assert.deepEqual(two.shelf, { projectId: 'p-1', path: 'u-2/b/x.txt' });
  assert.deepEqual(shelf.creates, [attachmentProjectRequestId('ws-1')], 'the project is created once and then recorded');
  const recorded = JSON.parse(await readFile(`${store.directory}/super-agent/attachments-project.json`, 'utf8'));
  assert.equal(recorded.projectId, 'p-1');
  assert.equal((await attachments.read({ kind: 'upload', id: 'u-2', name: 'x.txt', relativePath: 'b/x.txt' }, two)).toString(), 'second');
  assert.equal(await attachments.find({ kind: 'upload', id: 'u-3', name: 'y.txt', relativePath: 'y.txt' }), null);

  const full = shelfAttachmentStore({ client: fakeShelf({ full: true }).client, store, root: `${store.directory}/super-agent`, workspaceKey: 'ws-1' });
  await assert.rejects(full.write({ kind: 'upload', id: 'u-4', name: 'z.txt', relativePath: 'z.txt' }, Buffer.from('z'), 'text/plain'),
    (error: unknown) => error instanceof CloudTurnError && error.status === 413 && error.message === ATTACHMENT_MESSAGES.full);
}));

const sources = (overrides: Partial<PilotAttachmentSources> = {}): PilotAttachmentSources => ({
  upload: async id => (id === 'u-1'
    ? { relativePath: 'levels/one/map.json', mimeType: 'application/json', sizeBytes: 12, shelf: { projectId: 'p-1', path: 'u-1/levels/one/map.json' } }
    : id === 'u-2'
      ? { relativePath: 'levels/two/map.json', mimeType: 'application/json', sizeBytes: 14, shelf: { projectId: 'p-1', path: 'u-2/levels/two/map.json' } }
      : null),
  screenshot: async id => (id === 'shot-1' ? { shelf: { projectId: 'p-1', path: 'shot-1/shot-1.png' } } : null),
  hasGame: async gameId => gameId === 'game-1',
  ...overrides,
});

const annotation = (extra: Partial<NonNullable<SuperAgentResourceAttachment['annotation']>> = {}): SuperAgentResourceAttachment => ({
  id: 'annot-1',
  kind: 'browser-annotation',
  title: 'Move it left',
  annotation: {
    mode: 'region',
    pageUrl: '/motion-api/games/game-1/play/index.html?omBridge=omb_secret',
    comment: 'Move this button to the left',
    region: { x: 10, y: 20, width: 80, height: 40 },
    viewport: { width: 1280, height: 800 },
    screenshotUrl: '/cloud-api/super-agent/chats/chat-1/annotations/shot-1.png',
    screenshotPath: '/data/ws/other/secret.png',
    artifactKind: 'game-project',
    projectId: 'game-1',
    ...extra,
  },
});

function parse(text: string): Array<Record<string, any>> {
  const match = /^<openmotion-attachments>\n([\s\S]*)\n<\/openmotion-attachments>$/.exec(text);
  assert.ok(match, text);
  return JSON.parse(match[1]);
}

test('the attachment list names same-named uploads by path and writes out annotations and errors', async () => {
  const text = await pilotAttachments([
    { id: 'u-1', kind: 'file', title: 'map.json', rootKey: 'upload', filePath: '/etc/passwd' },
    { id: 'u-2', kind: 'file', title: 'map.json', rootKey: 'upload' },
    { id: 'game:game-1:src/main.js', kind: 'file', title: 'main.js', rootKey: 'game:game-1', filePath: 'src/main.js' },
    { id: 'game-1', kind: 'game-project', title: 'Game' },
    annotation(),
    annotation({ mode: 'console', screenshotUrl: undefined, comment: undefined, consoleErrors: ['[error] Boom (main.js:3)'] }),
  ], sources());
  const entries = parse(text);
  assert.deepEqual(entries.map(entry => entry.type), ['uploaded-file', 'uploaded-file', 'project-file', 'preview-annotation', 'runtime-errors']);
  assert.deepEqual(entries.slice(0, 2).map(entry => [entry.path, entry.shelf.path]), [
    ['levels/one/map.json', 'u-1/levels/one/map.json'],
    ['levels/two/map.json', 'u-2/levels/two/map.json'],
  ]);
  assert.deepEqual(entries[2], { type: 'project-file', gameId: 'game-1', path: 'src/main.js' });
  assert.equal(entries[3].gameId, 'game-1');
  assert.equal(entries[3].comment, 'Move this button to the left');
  assert.deepEqual(entries[3].screenshot, { shelf: { projectId: 'p-1', path: 'shot-1/shot-1.png' } });
  assert.deepEqual(entries[4].errors, ['[error] Boom (main.js:3)']);
  assert.doesNotMatch(text, /etc\/passwd|omb_secret|\/data\/ws/, 'paths and tokens from the browser are not passed on');
  assert.equal(await pilotAttachments([{ id: 'game-1', kind: 'game-project', title: 'Game' }], sources()), '');
});

test('an attachment the cloud Agent cannot get stops the send', async () => {
  const rejects = (attachments: SuperAgentResourceAttachment[], status: number, message: string) => assert.rejects(
    pilotAttachments(attachments, sources()),
    (error: unknown) => error instanceof CloudTurnError && error.status === status && error.message === message,
  );
  await rejects([{ id: 'u-9', kind: 'file', title: 'gone.txt', rootKey: 'upload' }], 400, PILOT_ATTACHMENT_MESSAGES.missing);
  await rejects([annotation({ screenshotUrl: '/cloud-api/super-agent/chats/chat-1/annotations/shot-9.png' })], 400, PILOT_ATTACHMENT_MESSAGES.missing);
  await rejects([{ id: 'kit-1', kind: 'brand-kit', title: 'Brand' }], 400, PILOT_ATTACHMENT_MESSAGES.unsupported);
  await rejects([{ id: 'custom:/etc:passwd', kind: 'file', title: 'passwd', rootKey: 'custom:/etc', filePath: 'passwd' }], 400, PILOT_ATTACHMENT_MESSAGES.unsupported);
  await rejects([{ id: 'x', kind: 'file', title: 'x', rootKey: 'game:game-1', filePath: '../other/x' }], 400, PILOT_ATTACHMENT_MESSAGES.unsupported);
  await rejects([annotation({ projectId: 'game-elsewhere' })], 404, PILOT_ATTACHMENT_MESSAGES.gameNotFound);
});

test('a long attachment list is shortened to its byte budget without leaving any attachment out', async () => {
  const big = 'x'.repeat(6000);
  const items = Array.from({ length: 12 }, (_, index) => annotation({
    mode: 'code-selection', screenshotUrl: undefined, codeSnippet: `${index}${big}`, filePath: `src/file-${index}.js`,
  }));
  const text = await pilotAttachments(items, sources());
  assert.ok(Buffer.byteLength(text, 'utf8') <= PILOT_ATTACHMENTS_MAX_BYTES);
  assert.deepEqual(parse(text).map(entry => entry.filePath), items.map((_, index) => `src/file-${index}.js`));
});

test('a preview annotation picks the game of the turn', () => {
  assert.equal(attachedGameId([annotation()]), 'game-1');
  assert.equal(attachedGameId([annotation(), { id: 'game-2', kind: 'game-project', title: 'Other' }]), 'game-2');
  assert.equal(attachedGameId([{ id: 'u-1', kind: 'file', title: 'a', rootKey: 'upload' }]), undefined);
});

/** Pilot's HTTP protocol, reduced to the calls a send makes. */
function startPilot() {
  const received: { text: string }[] = [];
  const created = new Set<string>();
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
      created.add((await readBody(req)).requestId);
      return reply(res, 200, { sessionId: 's-1' });
    }
    if (req.method === 'POST' && url.pathname === '/v1/sessions/s-1/inputs') {
      received.push({ text: (await readBody(req)).text });
      return reply(res, 200, { commandId: 'cmd-1' });
    }
    if (url.pathname === '/v1/sessions/s-1/inputs') {
      return reply(res, 200, { requestId: url.searchParams.get('requestId'), state: 'completed', finalCursor: '1', reason: null });
    }
    return reply(res, 404, { error: { code: 'not_found' } });
  });
  return { server, received };
}

test('a cloud turn hands Pilot its uploads from Shelf, and an unknown upload fails the send before Pilot', () => fixture(async store => {
  const saved = { ...process.env };
  const shelf = fakeShelf();
  const pilot = startPilot();
  await new Promise<void>(resolve => pilot.server.listen(0, '127.0.0.1', resolve));
  setGameShelfForTesting(shelf.client);
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    process.env.PILOT_URLS = `http://127.0.0.1:${(pilot.server.address() as AddressInfo).port}`;
    process.env.PILOT_TICKET = 'test-ticket';
    const service = new SuperAgentConversations(store);
    const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('not used'); } } as any;

    const first = await service.saveUploadedFile('map.json', Buffer.from('{"level":1}'), 'application/json', 'levels/one/map.json');
    const second = await service.saveUploadedFile('map.json', Buffer.from('{"level":2}'), 'application/json', 'levels/two/map.json');
    assert.equal(first.title, 'levels/one/map.json');
    assert.equal(first.filePath, 'levels/one/map.json', 'the cloud returns no server path');
    assert.ok(shelf.has('p-1', `${first.id}/levels/one/map.json`));
    assert.equal((await service.readUploadedFile(second.id)).buffer.toString(), '{"level":2}');

    const chat = await service.create({ engine: 'codex', permissionMode: 'on-request' });
    await service.start(chat.id, { requestId: 'req-1', text: 'Use these level maps', attachments: [first, second] }, runtime);
    const done = await service.waitForChat(chat.id);
    assert.equal(done.state, 'idle', done.error);
    assert.equal(pilot.received.length, 1);
    const [sent] = pilot.received;
    assert.ok(sent.text.startsWith('Use these level maps\n\n<openmotion-attachments>'), sent.text);
    assert.match(sent.text, new RegExp(`"path": "${first.id}/levels/one/map.json"`));
    assert.match(sent.text, new RegExp(`"path": "${second.id}/levels/two/map.json"`));

    const missing = { ...first, id: '00000000-0000-4000-8000-000000000999' };
    await assert.rejects(service.start(chat.id, { requestId: 'req-2', text: 'And this one', attachments: [missing] }, runtime),
      (error: unknown) => error instanceof CloudTurnError && error.status === 400);
    assert.equal(pilot.received.length, 1, 'Pilot did not get the refused message');

    // Another workspace cannot read this workspace's upload.
    await fixture(async other => {
      const elsewhere = new SuperAgentConversations(other);
      await assert.rejects(elsewhere.readUploadedFile(first.id), { message: 'UPLOAD_NOT_FOUND' });
    });
  } finally {
    process.env = saved;
    setGameShelfForTesting(undefined);
    await new Promise<void>(resolve => pilot.server.close(() => resolve()));
  }
}));

test('the cloud resource list offers only the workspace\'s own games', () => fixture(async store => {
  const saved = { ...process.env };
  setGameShelfForTesting(null);
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    const { game } = await gameProjectsFor(store.directory).create({ prompt: 'A small space racer', multiplayer: false });
    const all = await collectWorkspaceResources(store, { kind: 'all', limit: 200 });
    assert.deepEqual(all.items.map(item => [item.kind, item.id]), [['game-project', game.id]]);
    assert.deepEqual((await collectWorkspaceResources(store, { kind: 'brand-kit' })).items, []);
  } finally {
    process.env = saved;
    setGameShelfForTesting(undefined);
  }
}));
