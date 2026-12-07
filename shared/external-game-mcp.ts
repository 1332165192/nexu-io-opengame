/** Hosted OpenGame project operations available to external MCP clients. */
const studio = { enum: ['game'] };
const projectId = { type: 'string', minLength: 1, maxLength: 128 };
const versionId = { type: 'string', minLength: 1, maxLength: 200, pattern: '^\\S+$' };
const requestId = { type: 'string', pattern: '^[\\w-]{1,100}$' };
const path = { type: 'string', minLength: 1, maxLength: 240 };
const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function object(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}

export const externalGameTools = [
  {
    name: 'opendesign_project_read', title: 'OpenGame · Read Projects',
    description: 'List your hosted games or get one game by projectId and inspect its current version.',
    inputSchema: {
      ...object({ studio, action: { enum: ['list', 'get'] }, projectId }, ['studio', 'action']),
      oneOf: [object({ studio, action: { enum: ['list'] } }), object({ studio, action: { enum: ['get'] }, projectId })],
    },
    annotations: read,
  },
  {
    name: 'opendesign_project_write', title: 'OpenGame · Create Project',
    description: 'Create an owned game project with a title and a stable requestId. Reuse that requestId when retrying.',
    inputSchema: object({ studio, action: { enum: ['create'] }, title: { type: 'string', minLength: 1, maxLength: 200 }, requestId }),
    annotations: write,
  },
  {
    name: 'opendesign_file_read', title: 'OpenGame · Read Files',
    description: 'List the files in a game or read one UTF-8 source file by relative path. Pass versionId to read a pinned version.',
    inputSchema: {
      ...object({ studio, action: { enum: ['list', 'read'] }, projectId, versionId, path }, ['studio', 'action', 'projectId']),
      oneOf: [
        object({ studio, action: { enum: ['list'] }, projectId, versionId }, ['studio', 'action', 'projectId']),
        object({ studio, action: { enum: ['read'] }, projectId, versionId, path }, ['studio', 'action', 'projectId', 'path']),
      ],
    },
    annotations: read,
  },
  {
    name: 'opendesign_file_write', title: 'OpenGame · Write Files',
    description: 'Write a batch of UTF-8 game files atomically. Use the current version as expectedVersionId and reuse requestId on retry.',
    inputSchema: object({ studio, action: { enum: ['write'] }, projectId, expectedVersionId: versionId, requestId,
      files: { type: 'array', minItems: 1, maxItems: 100, items: object({ path, content: { type: 'string' } }) },
    }),
    annotations: write,
  },
  {
    name: 'opendesign_present', title: 'OpenGame · Present Preview',
    description: 'Get the owner’s sign-in-required play page for a saved game version.',
    inputSchema: object({ studio, target: { enum: ['artifact'] }, projectId, versionId }),
    annotations: read,
  },
] as const;

export type ExternalGameToolName = typeof externalGameTools[number]['name'];
