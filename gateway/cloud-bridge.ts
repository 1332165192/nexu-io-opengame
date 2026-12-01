/**
 * Cloud bridge for OpenGame conversations, games and Agent runtime directories (OPEND-5989).
 *
 * The cloud API (`src/entrypoints/api.ts`) authenticates the browser, then hands the raw Node
 * request and response to this module. The bridge runs the same `server.ts` handler the desktop
 * build uses, but against a data directory of the caller's workspace, so conversations and games
 * stay separate per workspace.
 *
 * `server.ts` and its dependencies are loaded dynamically after the environment is prepared:
 * the deployment mode must be `cloud` before any of that code runs, otherwise it would start
 * local Agent CLIs on the server.
 */
import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { WorkspaceStore } from '../workspace.ts';

type ServerModule = typeof import('../server.ts');
type WorkspaceModule = typeof import('../workspace.ts');
type SuperAgentModule = typeof import('./super-agent.ts');

export type OpenGameBridgeOptions = {
  /** Root of the persistent data disk; each workspace gets `<dataDir>/ws/<workspaceId>`. */
  dataDir: string;
  /** Public origin of the cloud app (`APP_PUBLIC_ORIGIN`). */
  publicOrigin: string;
};

export type OpenGameBridge = {
  /** Runs one request through `server.ts` for the given local workspace id. */
  handleOpenGame(req: IncomingMessage, res: ServerResponse, workspaceId: string): Promise<void>;
  /** Stops running conversations and ends open event streams before the HTTP server closes. */
  closeOpenGame(): Promise<void>;
};

export class OpenGameConfigError extends Error {
  constructor(message: string) {
    super(`OpenGame cloud bridge: ${message}`);
    this.name = 'OpenGameConfigError';
  }
}

const WORKSPACE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Validates the configuration and sets the environment `server.ts` reads.
 * Throws `OpenGameConfigError` instead of serving with a configuration that would misbehave.
 */
export function prepareCloudEnvironment(
  options: OpenGameBridgeOptions,
  env: NodeJS.ProcessEnv = process.env,
): { dataDir: string; publicOrigin: URL } {
  const dataDir = options.dataDir.trim();
  if (!dataDir) throw new OpenGameConfigError('MOTION_DATA_DIR is required');

  const mode = env.MOTION_DEPLOYMENT_MODE?.trim();
  if (mode && mode.toLowerCase() !== 'cloud') {
    throw new OpenGameConfigError(`MOTION_DEPLOYMENT_MODE must be "cloud", got "${mode}"`);
  }

  let publicOrigin: URL;
  try {
    publicOrigin = new URL(options.publicOrigin);
  } catch {
    throw new OpenGameConfigError(`APP_PUBLIC_ORIGIN is not a valid URL: "${options.publicOrigin}"`);
  }

  env.MOTION_DEPLOYMENT_MODE = 'cloud';
  // APP_PUBLIC_ORIGIN is the only public origin setting of the cloud app; `server.ts` reads the
  // same value under its own name, so it is always derived here and never configured separately.
  env.MOTION_PUBLIC_ORIGIN = publicOrigin.origin;
  env.MOTION_DATA_DIR = path.resolve(dataDir);
  // The shared editor is a desktop feature; on macOS it would otherwise start with the server code.
  env.MOTION_SHARED_EDITOR ??= '0';
  return { dataDir: path.resolve(dataDir), publicOrigin };
}

/** Prepares the environment, checks the data disk and loads `server.ts`. */
export async function createOpenGameBridge(
  options: OpenGameBridgeOptions,
  env: NodeJS.ProcessEnv = process.env,
): Promise<OpenGameBridge> {
  const { dataDir, publicOrigin } = prepareCloudEnvironment(options, env);
  try {
    await mkdir(path.join(dataDir, 'ws'), { recursive: true });
    await access(path.join(dataDir, 'ws'), constants.R_OK | constants.W_OK);
  } catch (error) {
    throw new OpenGameConfigError(
      `data directory "${dataDir}" is not writable (${(error as NodeJS.ErrnoException).code ?? String(error)})`,
    );
  }

  const [server, workspace, superAgent, runtimes] = await Promise.all([
    import('../server.ts') as Promise<ServerModule>,
    import('../workspace.ts') as Promise<WorkspaceModule>,
    import('./super-agent.ts') as Promise<SuperAgentModule>,
    import('./agent-runtimes.ts'),
  ]);
  if (runtimes.isLocalDirectEnabled(env)) {
    throw new OpenGameConfigError('local Agent CLIs are still enabled after setting the cloud deployment mode');
  }

  // Conversation services are cached per store object, so each workspace keeps one store for
  // the lifetime of the process. The store is created synchronously so concurrent first
  // requests of the same workspace share it.
  const stores = new Map<string, WorkspaceStore>();
  const storeFor = async (workspaceId: string): Promise<WorkspaceStore> => {
    const key = workspaceId.toLowerCase();
    let store = stores.get(key);
    if (!store) {
      store = new workspace.WorkspaceStore(path.join(dataDir, 'ws', key));
      stores.set(key, store);
    }
    await mkdir(store.directory, { recursive: true });
    return store;
  };
  // One context for the process; cloud requests run without the desktop editor, browser or tracking.
  const context: Parameters<ServerModule['handler']>[3] = {};
  let closing = false;

  return {
    async handleOpenGame(req, res, workspaceId) {
      if (closing) {
        res.writeHead(503, { 'Content-Type': 'application/json' }).end('{"code":"OPENGAME_SHUTTING_DOWN"}');
        return;
      }
      if (!WORKSPACE_ID.test(workspaceId)) {
        res.writeHead(400, { 'Content-Type': 'application/json' }).end('{"code":"INVALID_WORKSPACE"}');
        return;
      }
      const store = await storeFor(workspaceId);
      // `server.ts` only accepts its own host and requires Origin to match Host on writes.
      // The cloud app has one public origin, so requests are handled as if they arrived on it
      // even when a proxy rewrote the Host header.
      req.headers.host = publicOrigin.host;
      await server.handler(req, res, store, context);
    },
    async closeOpenGame() {
      closing = true;
      await Promise.allSettled(
        [...stores.values()].map(store => superAgent.superAgentConversations(store).close()),
      );
    },
  };
}
