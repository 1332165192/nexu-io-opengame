import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { createProjectsRouter } from '../../src/routes/projects.ts';
import {
  chatReferencesMotionProject,
  extractActiveAgentTurnState,
  messageReferencesMotionProject,
  type ActiveProjectAgentTurn,
} from '../../src/services/agent-turns.ts';
import { handleStudioError, type DisklessStudioDeps, type StudioVariables } from '../../src/studio/context.ts';
import { createStudioFileMutationsRoutes } from '../../src/studio/routes/file-mutations.ts';
import { createStudioFilesRoutes } from '../../src/studio/routes/files.ts';

const PROJECT_ID = '846c44a6-8942-4c33-ba0f-074a778b577a';

function makeAuth(authMethod: AuthContext['authMethod'] = 'session_cookie'): AuthContext {
  return {
    workspaceId: 'ws-1',
    userId: 'user-1',
    role: 'owner',
    scopes: ['projects:read', 'projects:write', 'assets:read', 'assets:write'],
    authMode: 'oidc',
    authMethod,
  };
}

test('chatReferencesMotionProject and extractActiveAgentTurnState identify live Motion turns cleanly', () => {
  assert.equal(extractActiveAgentTurnState({ state: 'running' }), 'running');
  assert.equal(extractActiveAgentTurnState({ state: 'waiting' }), 'waiting');
  assert.equal(extractActiveAgentTurnState({ state: 'idle' }), null);
  assert.equal(extractActiveAgentTurnState({ state: 'failed' }), null);
  assert.equal(extractActiveAgentTurnState({ state: 'cancelled' }), null);

  assert.equal(
    chatReferencesMotionProject(
      { artifacts: [{ kind: 'motion-project', projectId: PROJECT_ID }] },
      PROJECT_ID,
    ),
    true,
  );
  assert.equal(
    chatReferencesMotionProject(
      { artifacts: [{ kind: 'game-project', projectId: PROJECT_ID }] },
      PROJECT_ID,
    ),
    false,
  );
  assert.equal(
    chatReferencesMotionProject(
      { externalHandoff: { studio: 'motion', projectId: PROJECT_ID } },
      PROJECT_ID,
    ),
    true,
  );
  assert.equal(
    messageReferencesMotionProject(
      { role: 'user', attachments: [{ kind: 'motion-project', id: PROJECT_ID }] },
      PROJECT_ID,
    ),
    true,
  );
  assert.equal(
    messageReferencesMotionProject(
      { role: 'user', attachments: [{ kind: 'motion-project', id: 'other-id' }] },
      PROJECT_ID,
    ),
    false,
  );
});

test('OPEND-6424: /motion-api/project/status exposes activeAgentTurn and PATCH rename enforces soft lock across active -> terminal states', async () => {
  let activeTurn: ActiveProjectAgentTurn | null = { chatId: 'chat-motion-1', state: 'running' };
  let title = 'V7 Motion';
  let renameCalls = 0;

  const workspace = {
    async getCatalog() {
      return { activeId: PROJECT_ID, projects: [{ id: PROJECT_ID, title }], sessions: [] };
    },
    async getProject() {
      return {
        id: PROJECT_ID,
        title,
        sessionId: 'sess-1',
        revision: 'rev-7',
        currentVersionId: 'ver-7',
        currentVersionNumber: 7,
        currentHistorySeq: 7,
      };
    },
    async renameProject(_auth: AuthContext, _id: string, input: { title: string }) {
      renameCalls += 1;
      title = input.title;
      return { project: { id: PROJECT_ID, title }, replayed: false };
    },
  };

  let currentAuth = makeAuth('session_cookie');
  const app = createProjectsRouter({
    workspace: workspace as never,
    files: {} as never,
    history: {} as never,
    assetNames: {} as never,
    workRounds: {} as never,
    resolveActiveAgentTurn: async (_auth, projectId) => (projectId === PROJECT_ID ? activeTurn : null),
    resolveAuth: () => currentAuth,
  });

  // 1. Status reflects activeAgentTurn while Super Agent is running.
  const statusWhileRunning = await app.request(`/motion-api/project/status?view=summary&projectId=${PROJECT_ID}`);
  assert.equal(statusWhileRunning.status, 200);
  assert.deepEqual((await statusWhileRunning.json()).activeAgentTurn, { chatId: 'chat-motion-1', state: 'running' });

  // 2. Browser rename is rejected with 409 PROJECT_AGENT_ACTIVE while running.
  const blockedRename = await app.request(`/motion-api/projects/${PROJECT_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Window B Attempt', expectedTitle: 'V7 Motion' }),
  });
  assert.equal(blockedRename.status, 409);
  const blockedBody = await blockedRename.json();
  assert.equal(blockedBody.code, 'PROJECT_AGENT_ACTIVE');
  assert.equal(blockedBody.applied, false);
  assert.equal(renameCalls, 0);
  assert.equal(title, 'V7 Motion');

  // 2b. Browser trash & version restore are also blocked with 409 PROJECT_AGENT_ACTIVE.
  const blockedTrash = await app.request(`/motion-api/projects/${PROJECT_ID}/trash`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(blockedTrash.status, 409);
  assert.equal((await blockedTrash.json()).code, 'PROJECT_AGENT_ACTIVE');

  const blockedRestore = await app.request(`/motion-api/projects/${PROJECT_ID}/versions/ver-1/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(blockedRestore.status, 409);
  assert.equal((await blockedRestore.json()).code, 'PROJECT_AGENT_ACTIVE');

  // 3. Pilot's own turn auth is never locked out by the browser soft lock.
  currentAuth = makeAuth('pilot_turn');
  const pilotRename = await app.request(`/motion-api/projects/${PROJECT_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Agent V8 Title' }),
  });
  assert.equal(pilotRename.status, 200);
  assert.equal(title, 'Agent V8 Title');
  assert.equal(renameCalls, 1);

  // 4. Once the Super Agent turn ends (idle / failed / cancelled -> null), browser rename succeeds immediately.
  currentAuth = makeAuth('session_cookie');
  activeTurn = null;
  const statusAfterEnd = await app.request(`/motion-api/project/status?view=summary&projectId=${PROJECT_ID}`);
  assert.equal(statusAfterEnd.status, 200);
  assert.equal((await statusAfterEnd.json()).activeAgentTurn, null);

  const unlockedRename = await app.request(`/motion-api/projects/${PROJECT_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Window B Post-Run', expectedTitle: 'Agent V8 Title' }),
  });
  assert.equal(unlockedRename.status, 200);
  assert.equal(title, 'Window B Post-Run');
  assert.equal(renameCalls, 2);
});

test('OPEND-6424: Studio file PUT rejects browser writes with 409 PROJECT_AGENT_ACTIVE while allowing pilot_turn', async () => {
  let activeTurn: ActiveProjectAgentTurn | null = { chatId: 'chat-motion-1', state: 'running' };
  let commitCalls = 0;
  let currentAuth = makeAuth('session_cookie');

  const deps: DisklessStudioDeps = {
    db: {} as never,
    storage: {} as never,
    workspace: {} as never,
    files: {
      async commitChanges() {
        commitCalls += 1;
        return {
          versionsByPath: { 'index.html': '"sha256:abc"' },
          revision: 'rev-8',
          versionId: 'ver-8',
          writeToken: 'wt-1',
        };
      },
    } as never,
    history: {} as never,
    assetNames: {} as never,
    resolveActiveAgentTurn: async (_auth, projectId) => (projectId === PROJECT_ID ? activeTurn : null),
    resolveAuth: () => currentAuth,
  };

  const app = new Hono<{ Variables: StudioVariables }>();
  app.onError((err, c) => handleStudioError(c, err));
  app.route('/', createStudioFilesRoutes(deps));
  app.route('/', createStudioFileMutationsRoutes(deps));

  const blocked = await app.request(`/api/projects/${PROJECT_ID}/files/index.html`, {
    method: 'PUT',
    headers: { 'If-Match': '"sha256:prev"', 'Content-Type': 'text/plain' },
    body: '<html>stale</html>',
  });
  assert.equal(blocked.status, 409);
  const body = await blocked.json();
  assert.equal(body.code, 'PROJECT_AGENT_ACTIVE');
  assert.equal(commitCalls, 0);

  // Browser Studio text-edits/batch writes are also blocked with 409 PROJECT_AGENT_ACTIVE.
  const blockedTextBatch = await app.request(`/api/projects/${PROJECT_ID}/text-edits/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ edits: [] }),
  });
  assert.equal(blockedTextBatch.status, 409);
  assert.equal((await blockedTextBatch.json()).code, 'PROJECT_AGENT_ACTIVE');

  // Programmatic (non-pilot_turn) semantic file-mutation routes (`getSemanticEditAuth`) are also blocked.
  currentAuth = makeAuth('pat');
  const blockedMutation = await app.request(`/api/projects/${PROJECT_ID}/file-mutations/patch-element-batches`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ batches: [] }),
  });
  assert.equal(blockedMutation.status, 409);
  assert.equal((await blockedMutation.json()).code, 'PROJECT_AGENT_ACTIVE');
  assert.equal(commitCalls, 0);
  currentAuth = makeAuth('session_cookie');

  // Pilot turn writes pass through; browser writes pass once turn ends.
  currentAuth = makeAuth('pilot_turn');
  const pilotPut = await app.request(`/api/projects/${PROJECT_ID}/files/index.html`, {
    method: 'PUT',
    headers: { 'If-Match': '"sha256:prev"', 'Content-Type': 'text/plain' },
    body: '<html>pilot</html>',
  });
  assert.equal(pilotPut.status, 200);
  assert.equal(commitCalls, 1);

  currentAuth = makeAuth('session_cookie');
  activeTurn = null;
  const unlockedPut = await app.request(`/api/projects/${PROJECT_ID}/files/index.html`, {
    method: 'PUT',
    headers: { 'If-Match': '"sha256:abc"', 'Content-Type': 'text/plain' },
    body: '<html>user</html>',
  });
  assert.equal(unlockedPut.status, 200);
  assert.equal(commitCalls, 2);
});
