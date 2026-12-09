import { gamePropPalettes } from '../../shared/game-prop-palettes.ts';
import { gameTools } from '../../shared/game-tools.ts';
import { getKernelTool, inferGameTuneSubAction, normalizeGameKernelArgs } from '../../shared/opendesign-kernel-tools.ts';
import { normalizeToolInput, validateInput } from '../../shared/phase1-tools.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { CloudError } from '../contracts/errors.ts';

type Args = Record<string, unknown>;

/** Publish only the game operations this credential can execute against its bound Shelf project. */
function pilotTool(
  name: string,
  description: string,
  fields: readonly string[],
  selectors: Record<string, string[]> = {},
  options: { projectIdOptional?: boolean } = {},
) {
  const tool = getKernelTool(name)!;
  const source = tool.inputSchema.properties as Args;
  const properties = Object.fromEntries(fields.map(key => [key, source[key]]));
  properties.studio = { enum: ['game'] };
  properties.projectId = source.projectId;
  for (const [key, values] of Object.entries(selectors)) properties[key] = { enum: values };
  return {
    ...tool, description,
    inputSchema: {
      type: 'object',
      properties,
      required: ['studio', ...(options.projectIdOptional ? [] : ['projectId']), ...Object.keys(selectors)],
      additionalProperties: false,
    },
  };
}

export const pilotTurnGameTools = [
  pilotTool('opendesign_project_read', 'Read the current game and its file inventory.', [], { action: ['get'] }),
  pilotTool('opendesign_verify', 'Validate or audit the current game revision. Play the game and run its logic in your sandbox.', ['params'], { verifier: ['validate', 'compliance'] }),
  pilotTool('opendesign_project_write', 'Create a game (prompt, title, genre, style, setting, orientation, playableAd), duplicate a mounted game (projectId), or update a game\'s metadata or status. create and duplicate take a requestId; repeating it returns the same game. The result names the directory the new game is mounted at.', [
    'status', 'title', 'genre', 'style', 'setting', 'orientation', 'playableAd', 'params', 'prompt', 'requestId',
  ], { action: ['create', 'duplicate', 'update_meta', 'set_status'] }, { projectIdOptional: true }),
  pilotTool('opendesign_studio_action', 'Capture a game cover or inspect and adjust tuning with params.subAction (get, apply_draft, propose_presets, commit or reset). Use customize with params.subAction=get or save to edit an owned remix. Get returns customization, the current settings ready to save; save takes customization and shelfRevision from the latest get, so call get again after writing files. Its images and hero may name PNG, JPEG or WebP pictures of at most 4 MiB under assets/ in the game; pictures under assets/remix/ are moved into the settings. search_game_props takes optional params.query. import_game_prop takes params.catalogId and optional params.palette (original, glacier or ember) and returns a game-relative GLB path.', ['params'], { action: ['capture_cover', 'tune', 'customize', 'search_game_props', 'import_game_prop'] }),
  pilotTool('opendesign_publish', 'Publish the current game to its workspace market when requested.', [], { target: ['local_market'], action: ['publish'] }),
];
const toolsByName = new Map(pilotTurnGameTools.map(tool => [tool.name, tool]));
/**
 * Operations a cloud Pilot turn no longer offers (OPEND-6301), with what the Agent does instead. Sessions created
 * with earlier instructions may still ask for them, so the error says where the work moved.
 */
const retiredTools: Record<string, string> = {
  opendesign_file_read: 'Read the game files directly in the game\'s mounted directory under /workspace/projects/.',
};
const retiredVerifiers: Record<string, string> = {
  playtest: 'Open index.html in the game\'s mounted directory in your sandbox browser and play it there.',
  simulate: 'Run logic.js in your sandbox with Node, or load it in the sandbox browser.',
};
const propOperations = ['search_game_props', 'import_game_prop'].map(action => {
  const read = action === 'search_game_props';
  return {
    name: 'openmotion_game_' + action,
    annotations: { readOnlyHint: read },
    inputSchema: { type: 'object', properties: {
      id: { type: 'string' },
      ...(read ? { query: { type: 'string', maxLength: 200 } }
        : { catalogId: { type: 'string', maxLength: 256 }, palette: { enum: Object.keys(gamePropPalettes) } }),
    }, required: read ? ['id'] : ['id', 'catalogId'], additionalProperties: false },
  };
});
const gameOperations = new Map([...gameTools, ...propOperations].map(tool => [tool.name, tool]));

/** A game the Agent asks to create, or to copy from a game its conversation has mounted (OPEND-6489). */
export type PilotGameCreation = {
  action: 'create' | 'duplicate';
  requestId: string;
  sourceGameId?: string;
  fields?: { prompt?: string; title?: string; genre?: string; style?: string; setting?: string; orientation?: string; playableAd?: boolean };
};

/** The create or duplicate request of an `opendesign_project_write` call, or undefined for any other call. */
export function pilotGameCreation(name: string, raw: Args): PilotGameCreation | undefined {
  if (name !== 'opendesign_project_write' || (raw.action !== 'create' && raw.action !== 'duplicate')) return undefined;
  const input = normalizeGameKernelArgs(name, raw) as Args;
  validateInput(toolsByName.get(name)!.inputSchema, input);
  const { studio: _studio, projectId, action, requestId, params, status, ...fields } = input;
  if (typeof requestId !== 'string') throw new ToolInputError(`requestId is required to ${action} a game.`, 'requestId', 'missing');
  if (params !== undefined || status !== undefined) {
    throw new ToolInputError(`Pass the ${action} fields at the top level; status and params are not used.`, 'params', 'invalid_combination');
  }
  if (action === 'duplicate') {
    if (typeof projectId !== 'string') throw new ToolInputError('Pass the game to copy as projectId.', 'projectId', 'missing');
    if (Object.keys(fields).length) throw new ToolInputError('duplicate copies the game as it is; update the copy afterwards.', 'action', 'invalid_combination');
    return { action, requestId, sourceGameId: projectId };
  }
  if (projectId !== undefined) throw new ToolInputError('create makes a new game; do not pass projectId.', 'projectId', 'invalid_combination');
  if (typeof fields.prompt !== 'string' && typeof fields.title !== 'string') {
    throw new ToolInputError('Describe the new game in prompt, or give it a title.', 'prompt', 'missing');
  }
  return { action: 'create', requestId, fields: fields as PilotGameCreation['fields'] };
}

/**
 * Route a validated Kernel operation to the existing revision-aware game bridge. Whether the conversation may act on
 * the named game is decided by the caller against the conversation's mounted projects (OPEND-6489).
 */
export function pilotGameOperation(name: string, raw: Args) {
  const tool = toolsByName.get(name);
  if (!tool) {
    const instead = Object.hasOwn(retiredTools, name) ? `. ${retiredTools[name]}` : '';
    throw new CloudError('NOT_FOUND', `MCP_TOOL_NOT_EXPOSED: ${name}${instead}`, { status: 404, applied: false });
  }
  const input = normalizeGameKernelArgs(name, raw) as Args;
  if (name === 'opendesign_verify' && typeof input.verifier === 'string' && Object.hasOwn(retiredVerifiers, input.verifier)) {
    throw new ToolInputError(`verifier="${input.verifier}" is not available in OpenGame cloud. ${retiredVerifiers[input.verifier]}`, 'verifier', 'invalid_enum');
  }
  validateInput(tool.inputSchema, input);
  const { studio, projectId, action, target, verifier, params, ...fields } = input;
  if (typeof projectId !== 'string') throw new ToolInputError('Pass the game as projectId.', 'projectId', 'missing');
  const gameId = projectId;
  const options = { ...(params as Args), ...fields };
  if (Object.hasOwn(options, 'id') || Object.hasOwn(options, 'projectId') || Object.hasOwn(options, 'studio')) {
    throw new ToolInputError('Pass the game identity as studio and projectId at the top level.', 'params', 'invalid_combination');
  }

  let operation: string;
  let result = (value: Args): Args => value;
  switch (name) {
    case 'opendesign_project_read':
      operation = 'get';
      result = value => ({ ...value, studio });
      break;
    case 'opendesign_verify':
      operation = verifier === 'compliance' ? 'compliance_audit' : String(verifier);
      break;
    case 'opendesign_project_write':
      operation = String(action);
      break;
    case 'opendesign_studio_action':
      operation = String(action);
      if (action === 'tune') {
        const subAction = options.subAction ?? options.action ?? inferGameTuneSubAction(options);
        if (options.action !== undefined && options.action !== subAction) {
          throw new ToolInputError('Conflicting tune sub-actions.', 'params', 'invalid_combination');
        }
        delete options.subAction;
        options.action = subAction;
      }
      break;
    case 'opendesign_publish':
      operation = 'publish';
      break;
    default:
      throw new Error('No Pilot game operation for ' + name);
  }
  const bridge = gameOperations.get('openmotion_game_' + operation)!;
  const args = normalizeToolInput(bridge.inputSchema, { ...options, id: gameId });
  validateInput(bridge.inputSchema, args);
  return { bridge, args, result, gameId };
}
