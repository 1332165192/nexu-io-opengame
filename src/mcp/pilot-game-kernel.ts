import { gamePropPalettes } from '../../shared/game-prop-palettes.ts';
import { gameTools } from '../../shared/game-tools.ts';
import { getKernelTool, inferGameTuneSubAction, normalizeGameKernelArgs } from '../../shared/opendesign-kernel-tools.ts';
import { normalizeToolInput, validateInput } from '../../shared/phase1-tools.ts';
import { sliceUtf8TextFile } from '../../shared/slice-utf8-file.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { CloudError } from '../contracts/errors.ts';

type Args = Record<string, unknown>;

/** Publish only the game operations this credential can execute against its bound Shelf project. */
function pilotTool(
  name: string,
  description: string,
  fields: readonly string[],
  selectors: Record<string, string[]> = {},
) {
  const tool = getKernelTool(name)!;
  const source = tool.inputSchema.properties as Args;
  const properties = Object.fromEntries(fields.map(key => [key, source[key]]));
  properties.studio = { enum: ['game'] };
  properties.projectId = source.projectId;
  for (const [key, values] of Object.entries(selectors)) properties[key] = { enum: values };
  return {
    ...tool, description,
    inputSchema: { type: 'object', properties, required: ['studio', 'projectId', ...Object.keys(selectors)], additionalProperties: false },
  };
}

export const pilotTurnGameTools = [
  pilotTool('opendesign_project_read', 'Read the current game and its file inventory.', [], { action: ['get'] }),
  pilotTool('opendesign_file_read', 'List files or read a UTF-8 file in the current game, optionally by byte range.', ['path', 'offset', 'length']),
  pilotTool('opendesign_verify', 'Validate, simulate, playtest or audit the current game revision.', [
    'clients', 'players', 'durationMs', 'maxTicks', 'room', 'movementThreshold', 'expectedPhase',
    'waitForReadyMs', 'query', 'containerAudit', 'audioAudit', 'personaAudit', 'scripts', 'params',
  ], { verifier: ['validate', 'simulate', 'playtest', 'compliance'] }),
  pilotTool('opendesign_project_write', 'Update game metadata or its status.', [
    'status', 'title', 'genre', 'style', 'setting', 'orientation', 'playableAd', 'params',
  ], { action: ['update_meta', 'set_status'] }),
  pilotTool('opendesign_studio_action', 'Capture a game cover or inspect and adjust tuning with params.subAction (get, apply_draft, propose_presets, commit or reset). Use customize with params.subAction=get or save to edit an owned remix. Save takes customization and shelfRevision. search_game_props takes optional params.query. import_game_prop takes params.catalogId and optional params.palette (original, glacier or ember) and returns a game-relative GLB path.', ['params'], { action: ['capture_cover', 'tune', 'customize', 'search_game_props', 'import_game_prop'] }),
  pilotTool('opendesign_publish', 'Publish the current game to its workspace market when requested.', [], { target: ['local_market'], action: ['publish'] }),
];
const toolsByName = new Map(pilotTurnGameTools.map(tool => [tool.name, tool]));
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

/** Route a validated Kernel operation to the existing revision-aware game bridge. */
export function pilotGameOperation(name: string, raw: Args, gameId: string) {
  const tool = toolsByName.get(name);
  if (!tool) throw new CloudError('NOT_FOUND', `MCP_TOOL_NOT_EXPOSED: ${name}`, { status: 404, applied: false });
  const input = normalizeGameKernelArgs(name, raw) as Args;
  validateInput(tool.inputSchema, input);
  const { studio, projectId, action, target, verifier, params, ...fields } = input;
  if (projectId !== gameId) {
    throw new CloudError('FORBIDDEN', `Game tools in this Pilot turn can only act on game ${gameId}.`, {
      status: 403, applied: false, details: { legacyCode: 'game_not_in_turn', gameId },
    });
  }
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
    case 'opendesign_file_read': {
      const { offset, length } = options;
      delete options.offset;
      delete options.length;
      if (options.path) {
        operation = 'read_file';
        if (offset !== undefined || length !== undefined) {
          result = value => ({
            ...sliceUtf8TextFile(value as { path: string; content: string }, offset as number | undefined, length as number | undefined),
            revision: value.revision,
          });
        }
      } else {
        if (offset !== undefined || length !== undefined) throw new ToolInputError('File ranges require path.', 'path', 'missing');
        operation = 'get';
        result = value => ({ studio, projectId, files: value.files, revision: value.revision });
      }
      break;
    }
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
  return { bridge, args, result };
}
