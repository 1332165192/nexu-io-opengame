/**
 * OpenDesign Kernel v2 MCP tool definitions (15 constant O(1) base tools + optional MCP App extensions).
 * Browser-safe: zero Node built-in imports.
 */
import { inlineVideoUri } from './inline-video.ts';
import { providerSetupEntries } from './workspace-url.ts';
import {
  KERNEL_GATE_LIMITS,
  type KernelGateReport,
  type KernelGateViolation,
  type ResponseEnvelopeKind,
} from './registries/types.ts';
import { STUDIO_SPECS, findStudioOperation } from './registries/studio-registry.ts';

export type KernelToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
};

export type KernelToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: KernelToolAnnotations;
  _meta?: Record<string, unknown>;
};

const readLocal: KernelToolAnnotations = { readOnlyHint: true, openWorldHint: false };
const readOpen: KernelToolAnnotations = { readOnlyHint: true, openWorldHint: true };
const writeLocal: KernelToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const writeOpen: KernelToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const obj = (properties: Record<string, unknown>, required: string[] = [], additionalProperties = false) => ({
  type: 'object',
  properties,
  required,
  additionalProperties,
});

const studioEnum = { enum: STUDIO_SPECS.map(s => s.id) };
const idStr = { type: 'string', minLength: 1, maxLength: 128 };
const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const reqId = { type: 'string', pattern: '^[\\w-]{1,100}$' };
const rev = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const relPath = { type: 'string', minLength: 1, maxLength: 240 };

const compactGameInput = obj({
  type: { enum: ['key', 'mouse', 'wait', 'screenshot', 'burst', 'action'] },
  key: { type: 'string', maxLength: 32 },
  event: { enum: ['down', 'up', 'press', 'move', 'click'] },
  x: { type: 'number', minimum: 0, maximum: 1280 },
  y: { type: 'number', minimum: 0, maximum: 720 },
  selector: { type: 'string', maxLength: 80 },
  button: { enum: ['left', 'middle', 'right'] },
  ms: { type: 'integer', minimum: 0, maximum: 10000 },
  label: { type: 'string', maxLength: 40 },
  count: { type: 'integer', minimum: 2, maximum: 6 },
  intervalMs: { type: 'integer', minimum: 50, maximum: 500 },
  action: { type: 'object', additionalProperties: true },
}, ['type']);

const compactSimStep = obj({
  fromTick: { type: 'integer', minimum: 1, maximum: 10000 },
  toTick: { type: 'integer', minimum: 1, maximum: 10000 },
  action: { type: 'object', additionalProperties: true },
}, ['fromTick', 'toTick', 'action']);

export const OPENDESIGN_KERNEL_TOOLS: readonly KernelToolDefinition[] = [
  // 1. Meta-discovery & workspace health
  {
    name: 'opendesign_discover',
    title: 'OpenDesign · Discover',
    description:
      'Read-only discovery for Studios, live multimodal capabilities, providers, models, automation commands, and workspace status. Call target=studios to list or describe Studio specs/schemas; target=capabilities with action=list|describe|quote before paid media runs; target=providers|models for BYOK/Cloud setup; target=automation for batch/trigger/scenario schemas; target=workspace to verify dataDirectory and counts.',
    inputSchema: obj(
      {
        target: { enum: ['studios', 'capabilities', 'providers', 'models', 'automation', 'workspace'] },
        action: { enum: ['list', 'describe', 'quote'] },
        id: idStr,
        operation: idStr,
        provider: { type: 'string', maxLength: 80 },
        modality: { enum: ['image', 'video', 'audio', '3d'] },
        query: { type: 'string', maxLength: 200 },
        options: { type: 'object', additionalProperties: true },
        parameters: { type: 'object', additionalProperties: true },
        model: { type: 'string', maxLength: 300 },
        includeComingSoon: { type: 'boolean' },
        refresh: { type: 'boolean' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['target'],
    ),
    annotations: readOpen,
  },

  // 2. Unified catalog (includes workflows fallback for hosts without resources/read)
  {
    name: 'opendesign_catalog',
    title: 'OpenDesign · Catalog',
    description:
      'Read-only catalog search across templates, skills, design systems, public 2D/3D asset models, and L2 workflow documents (kind=workflows serves opendesign://workflow/* guides when the host lacks resources/read). Filter by optional studio (game|design|motion) and query, then fetch exact entries with action=get.',
    inputSchema: obj(
      {
        kind: { enum: ['templates', 'skills', 'design_systems', 'models_2d', 'models_3d', 'workflows'] },
        action: { enum: ['list', 'search', 'get'] },
        studio: studioEnum,
        id: { type: 'string', minLength: 1, maxLength: 256 },
        query: { type: 'string', maxLength: 200 },
        scenario: { type: 'string', maxLength: 80 },
        category: { type: 'string', maxLength: 80 },
        referencePath: relPath,
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        cursor: { type: 'string', maxLength: 2000 },
      },
      ['kind', 'action'],
    ),
    annotations: readOpen,
  },

  // 3. Cross-studio project read
  {
    name: 'opendesign_project_read',
    title: 'OpenDesign · Project Read',
    description:
      'Read projects and version histories across Game, Design, and Motion studios without mutating workspace state. Use action=list (optional studio filter, trashed, cursor) to browse, action=get with projectId to inspect metadata, revision/version locks and file inventory, or action=versions to page content snapshots.',
    inputSchema: obj(
      {
        action: { enum: ['list', 'get', 'versions'] },
        studio: studioEnum,
        projectId: idStr,
        sessionId: idStr,
        trashed: { type: 'boolean' },
        cursor: { type: 'string', maxLength: 2000 },
        exportJobId: idStr,
        workId: uuid,
        expectedRevision: rev,
      },
      ['action'],
    ),
    annotations: readLocal,
  },

  // 4. Cross-studio file read
  {
    name: 'opendesign_file_read',
    title: 'OpenDesign · File Read',
    description:
      'Read UTF-8 source files or list file inventory inside any Game, Design, or Motion project under safe path containment. Pass projectId and relative path (with optional offset/length for bounded slices), or omit path to list files.',
    inputSchema: obj(
      {
        projectId: idStr,
        studio: studioEnum,
        path: relPath,
        offset: { type: 'integer', minimum: 0, maximum: 50_000_000 },
        length: { type: 'integer', minimum: 1, maximum: 2_097_152 },
      },
      ['projectId'],
    ),
    annotations: readLocal,
  },

  // 5. Workspace asset & brand kit read
  {
    name: 'opendesign_asset_read',
    title: 'OpenDesign · Asset Read',
    description:
      'Read workspace assets, pinned asset versions, and Brand Kits. action=read returns native image/audio content blocks (and 1-12 frame contact sheets for video) at a pinned assetId/versionId for direct visual/audio inspection.',
    inputSchema: obj(
      {
        action: { enum: ['list', 'get', 'read', 'brand_kit_list', 'brand_kit_get'] },
        assetId: uuid,
        versionId: uuid,
        kitId: idStr,
        modality: { enum: ['image', 'video', 'audio', '3d'] },
        query: { type: 'string', maxLength: 200 },
        timestamps: { type: 'array', maxItems: 12, items: { type: 'number', minimum: 0 } },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['action'],
    ),
    annotations: readLocal,
  },

  // 6. Cross-studio read-only verification (with compact inline hot playtest/simulate)
  {
    name: 'opendesign_verify',
    title: 'OpenDesign · Verify',
    description:
      'Run read-only project verification across studios: Game validate (static/CSP/logic checks), playtest (headless Chrome with scripted inputs, invariants, screenshots), simulate (deterministic logic.js); Motion lint/info; Design check. Does not publish or alter user browsers.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: idStr,
        studio: studioEnum,
        verifier: { enum: ['validate', 'playtest', 'simulate', 'lint', 'info', 'check'] },
        params: {
          type: 'object',
          additionalProperties: true,
          properties: {
            clients: { type: 'integer', minimum: 1, maximum: 4 },
            players: { type: 'integer', minimum: 1, maximum: 4 },
            durationMs: { type: 'integer', minimum: 0, maximum: 60000 },
            maxTicks: { type: 'integer', minimum: 1, maximum: 10000 },
            room: { type: 'string', maxLength: 100 },
            movementThreshold: { type: 'number', minimum: 0, maximum: 100 },
            expectedPhase: { type: 'string', maxLength: 64 },
            waitForReadyMs: { type: 'integer', minimum: 0, maximum: 30000 },
            scripts: {
              anyOf: [
                { enum: ['idle', 'reference'] },
                { type: 'array', maxItems: 1000, items: { anyOf: [compactGameInput, compactSimStep, { enum: ['idle', 'reference'] }, { type: 'array', maxItems: 1000, items: { anyOf: [compactGameInput, compactSimStep] } }] } },
              ],
            },
          },
        },
      },
      required: ['projectId', 'verifier'],
      additionalProperties: false,
    },
    annotations: readLocal,
  },

  // 7. Non-destructive project mutation (no hard delete)
  {
    name: 'opendesign_project_write',
    title: 'OpenDesign · Project Write',
    description:
      'Non-destructive project mutations across studios: create (requires studio and params matching discover target=studios), update_meta, set_status (game), duplicate, archive (reversible trash), restore, and restore_version. Hard delete is prohibited. Pass stable requestId for safe retries; validation errors return expectedSchema.',
    inputSchema: obj(
      {
        action: { enum: ['create', 'update_meta', 'set_status', 'duplicate', 'archive', 'restore', 'restore_version'] },
        studio: studioEnum,
        projectId: idStr,
        requestId: reqId,
        expectedRevision: rev,
        expectedVersionId: idStr,
        versionId: idStr,
        status: { enum: ['building', 'ready', 'failed'] },
        title: { type: 'string', minLength: 1, maxLength: 200 },
        params: { type: 'object', additionalProperties: true },
      },
      ['action'],
    ),
    annotations: writeLocal,
  },

  // 8. Cross-studio file write & project asset import
  {
    name: 'opendesign_file_write',
    title: 'OpenDesign · File Write',
    description:
      'Write UTF-8 source files or import pinned/local assets into a project across studios. Respects StudioSpec.filePolicy concurrency locks: Game needs no lock (templates are read-only), Design requires expectedRevision, Motion requires expectedRevision + expectedVersionId. Missing lock errors declare requiredLockFields.',
    inputSchema: obj(
      {
        action: { enum: ['write', 'import_asset'] },
        projectId: idStr,
        studio: studioEnum,
        requestId: reqId,
        expectedRevision: rev,
        expectedVersionId: idStr,
        files: { type: 'array', minItems: 1, maxItems: 100, items: obj({ path: relPath, content: { type: 'string' } }, ['path', 'content']) },
        deletes: { type: 'array', maxItems: 100, items: relPath },
        entry: relPath,
        summary: { type: 'string', maxLength: 300 },
        assetId: uuid,
        versionId: uuid,
        path: relPath,
        items: { type: 'array', minItems: 1, maxItems: 100, items: obj({ itemId: idStr, sourcePath: { type: 'string', maxLength: 4096 }, licensePath: { type: 'string', maxLength: 4096 }, name: { type: 'string', maxLength: 200 } }, ['itemId', 'sourcePath']) },
        params: { type: 'object', additionalProperties: true },
      },
      ['action', 'projectId'],
    ),
    annotations: writeLocal,
  },

  // 9. Workspace asset & brand kit write
  {
    name: 'opendesign_asset_write',
    title: 'OpenDesign · Asset Write',
    description:
      'Mutate workspace assets and Brand Kits without paid generation: import local files into Workspace Assets, update asset metadata, acquire_catalog for free public 2D/3D catalog assets, or brand_kit_write to manage Brand Kits. Reuse stable requestId on retries.',
    inputSchema: obj(
      {
        action: { enum: ['import', 'update', 'acquire_catalog', 'brand_kit_write'] },
        requestId: reqId,
        assetId: uuid,
        catalogId: { type: 'string', minLength: 1, maxLength: 256 },
        dimension: { enum: ['2d', '3d'] },
        sourcePath: { type: 'string', minLength: 1, maxLength: 4096 },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        params: { type: 'object', additionalProperties: true },
      },
      ['action'],
    ),
    annotations: writeOpen,
  },

  // 10. Studio domain-specific actions (REDLINE <= 1200 chars: WeChat key isolation & upload safety)
  {
    name: 'opendesign_studio_action',
    title: 'OpenDesign · Studio Action',
    description:
      'Execute studio-specific mutations: Game (capture_cover, trailer, wechat), Design (comments, export, import, open_in), Motion (export, canvas, captions, work_round, archive). WECHAT SECURITY REDLINE: read subAction=status first (read-only); upload private keys are selected only via the page file control and never reach the Agent—NEVER ask the user for key text or local key file paths. ip_check, preview and upload contact WeChat; upload requires explicit user authorization. If upload outcome is uncertain, ask the user to inspect Mini Program console then call confirm_upload(present); retrying the same uncertain version is refused unless confirmMissing=true. Hot actions accept typed params directly; call opendesign_discover(target=studios, action=describe) or inspect returned expectedSchema for long-tail options.',
    inputSchema: obj(
      {
        projectId: idStr,
        studio: studioEnum,
        action: { enum: ['capture_cover', 'trailer', 'wechat', 'comments', 'export', 'import', 'open_in', 'canvas', 'captions', 'work_round', 'archive'] },
        requestId: reqId,
        params: {
          type: 'object',
          additionalProperties: true,
          properties: {
            subAction: { type: 'string', maxLength: 40 },
            appid: { type: 'string', pattern: '^wx[0-9a-fA-F]{16}$' },
            step: { enum: ['account', 'testers', 'category', 'review', 'filing', 'release'] },
            version: { type: 'string', pattern: '^\\d+\\.\\d+\\.\\d+$' },
            desc: { type: 'string', maxLength: 200 },
            confirmMissing: { type: 'boolean' },
            present: { type: 'boolean' },
            delayMs: { type: 'integer', minimum: 0, maximum: 10000 },
            waitForReadyMs: { type: 'integer', minimum: 0, maximum: 30000 },
            actions: { type: 'array', maxItems: 100, items: compactGameInput },
            expectedRevision: rev,
            expectedVersionId: idStr,
            versionId: idStr,
            commentId: uuid,
            expectedCommentRevision: { type: 'integer', minimum: 1, maximum: 1_000_000 },
            text: { type: 'string', maxLength: 4000 },
            status: { enum: ['open', 'resolved'] },
            anchor: { type: 'object', additionalProperties: true },
            format: { type: 'string', maxLength: 40 },
            outputPath: { type: 'string', maxLength: 1000 },
          },
        },
      },
      ['action'],
    ),
    annotations: writeOpen,
  },

  // 11. Billed multimodal capability execution (REDLINE <= 1200 chars: anti-double-billing & idempotency)
  {
    name: 'opendesign_capability_run',
    title: 'OpenDesign · Capability Run',
    description:
      'Execute a registered multimodal capability (remove-background, relight, character, camera-control, multi-shot, native-audio, text-to-image, image-edit, text-to-video, image-to-video, music, sound-effects, speech, asr-transcribe, 3d-asset, 3d-world) or configured provider model directly. BILLING & IDEMPOTENCY REDLINE: requires a stable requestId—NEVER resubmit a paid task with a new requestId on timeout or uncertain outcome. For async jobs poll or recover via opendesign_job(status|resume|retry_save); for long-running script capabilities (3d-asset, 3d-world) re-invoke opendesign_capability_run with the exact same requestId and inputs to resume from its saved remote checkpoint without re-billing. Pass dryRun=true to validate inputs and inspect resolved executor/model and spend quote without submitting a paid job. Errors carry retrySafe:false when resubmission would risk double-billing.',
    inputSchema: obj(
      {
        requestId: reqId,
        capabilityId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,80}$' },
        model: { type: 'string', minLength: 1, maxLength: 300 },
        modality: { enum: ['image', 'video', 'audio'] },
        mode: { enum: ['text-to-image', 'text-to-video', 'text-to-audio', 'text-to-speech'] },
        prompt: { type: 'string', minLength: 0, maxLength: 20000 },
        options: { type: 'object', additionalProperties: true },
        parameters: { type: 'object', additionalProperties: true },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        assetId: uuid,
        parentVersionId: uuid,
        references: { type: 'array', items: obj({ assetId: uuid, versionId: uuid }, ['assetId', 'versionId']) },
        conversationId: uuid,
        projectId: idStr,
        sourcePath: { type: 'string', minLength: 1, maxLength: 4096 },
        language: { type: 'string', minLength: 2, maxLength: 32 },
        dryRun: { type: 'boolean' },
      },
      ['requestId'],
    ),
    annotations: writeOpen,
  },

  // 12. Unified async job lifecycle (per-action read-only for list/status long-polling)
  {
    name: 'opendesign_job',
    title: 'OpenDesign · Job',
    description:
      'Unified async job manager across multimodal generation and Motion export jobs. list and status are read-only (status supports long-polling without approval prompts); cancel requests cancellation; retry_save saves retained local outputs without another model call; resume rechecks an eligible interrupted Cloud/account task without re-billing.',
    inputSchema: obj(
      {
        action: { enum: ['list', 'status', 'cancel', 'retry_save', 'resume'] },
        jobId: idStr,
        requestId: reqId,
        projectId: idStr,
        studio: studioEnum,
        conversationId: uuid,
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['action'],
    ),
    annotations: writeOpen,
  },

  // 13. External publish boundary (REDLINE <= 1200 chars: explicit authorization & sign-in boundary)
  {
    name: 'opendesign_publish',
    title: 'OpenDesign · Publish',
    description:
      'Publish or manage live external/market releases. PUBLISH AUTHORIZATION REDLINE: requires explicit user authorization and passing validation before publishing. target=local_market revalidates and lists a workspace game in the local game market (returns playUrl and nextSteps; no internet hosting). target=cloud_web deploys, checks status (action=deploy_status, read-only), or unpublishes a live HTTPS OpenDesign Cloud share link for Design Studio projects or standalone HTML pages (requires OpenDesign sign-in; returns settingsHandoff when signed out without mutating external state). Never auto-publish during drafting.',
    inputSchema: obj(
      {
        target: { enum: ['cloud_web', 'local_market'] },
        action: { enum: ['publish', 'deploy', 'deploy_status', 'unpublish', 'list'] },
        studio: studioEnum,
        projectId: idStr,
        requestId: reqId,
        params: { type: 'object', additionalProperties: true },
      },
      ['target'],
    ),
    annotations: writeOpen,
  },

  // 14. Host presentation adapter (artifact vs workspace_surface; NO MCP Apps)
  {
    name: 'opendesign_present',
    title: 'OpenDesign · Present',
    description:
      'Read-only host presentation adapter for opening live Studio previews or workspace surfaces. Use target=artifact with projectId or assetId to return previewUrl/handoff or mark an asset for presentation; use target=workspace_surface with surface=explore|templates|providers (and optional entry) to open workspace onboarding or provider sign-in/upgrade cards.',
    inputSchema: obj(
      {
        target: { enum: ['artifact', 'workspace_surface'] },
        studio: studioEnum,
        projectId: idStr,
        sessionId: idStr,
        assetId: uuid,
        versionId: uuid,
        animation: { type: 'string', maxLength: 512 },
        surface: { enum: ['explore', 'templates', 'providers'] },
        entry: { enum: [...providerSetupEntries] },
        presentation: { enum: ['foreground', 'background', 'now'] },
        embedded: { type: 'boolean' },
        expectedRevision: rev,
        expectedVersionId: idStr,
      },
      ['target'],
    ),
    annotations: readLocal,
  },

  // 15. Thin automation shell (~400B; detailed schemas via discover target=automation)
  {
    name: 'opendesign_automation',
    title: 'OpenDesign · Automation',
    description:
      'Thin automation shell for batch runs, webhook/schedule triggers, and multi-step scenarios. Call opendesign_discover(target=automation) for full command schemas.',
    inputSchema: obj(
      {
        kind: { enum: ['batch', 'trigger', 'scenario'] },
        command: { type: 'string', minLength: 1, maxLength: 60 },
        requestId: reqId,
        params: { type: 'object', additionalProperties: true },
      },
      ['kind', 'command'],
    ),
    annotations: writeOpen,
  },
];

/** Optional MCP App extension (outside 15 base slots; exposed only when host negotiates io.modelcontextprotocol/ui). */
export const opendesignShowVideoTool: KernelToolDefinition = {
  name: 'opendesign_show_video',
  title: 'OpenDesign · Final Video',
  description:
    'Optional MCP App fallback player for a verified completed MP4 export when host-native video preview is unavailable. Read-only; call once after export completes, never during authoring.',
  inputSchema: obj({ projectId: idStr, workId: uuid }, ['projectId', 'workId']),
  annotations: readLocal,
  _meta: { ui: { resourceUri: inlineVideoUri }, 'openai/ui': { preferredModelDisplayMode: 'inline' } },
};

export const OPENDESIGN_TEMPLATE_APP_NAME = 'opendesign_show_templates';

export const OPENDESIGN_OPTIONAL_APP_NAMES = new Set([
  opendesignShowVideoTool.name,
  OPENDESIGN_TEMPLATE_APP_NAME,
]);

const kernelToolMap = new Map<string, KernelToolDefinition>(
  OPENDESIGN_KERNEL_TOOLS.map(tool => [tool.name, tool]),
);

export function isKernelV2Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.OPENDESIGN_MCP_KERNEL?.trim().toLowerCase();
  return raw === 'v2' || raw === '2' || raw === 'opendesign';
}

export function isKernelToolName(name: unknown): name is string {
  return typeof name === 'string' && (kernelToolMap.has(name) || OPENDESIGN_OPTIONAL_APP_NAMES.has(name));
}

export function getKernelTool(name: string): KernelToolDefinition | undefined {
  if (name === opendesignShowVideoTool.name) return opendesignShowVideoTool;
  return kernelToolMap.get(name);
}

/**
 * Per-action authorization annotations for Kernel v2 tools.
 * Preserves read-only auto-approval for opendesign_job(list|status), wechat(status),
 * design comments(list), and cloud_web(deploy_status).
 */
export function kernelToolAnnotations(name: string, args: unknown): KernelToolAnnotations | undefined {
  const input = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  if (name === 'opendesign_job') {
    const action = typeof input.action === 'string' ? input.action : '';
    if (action === 'list' || action === 'status') return readOpen;
    return writeOpen;
  }
  if (name === 'opendesign_publish') {
    const action = typeof input.action === 'string' ? input.action : '';
    if (action === 'deploy_status' || action === 'list') return readOpen;
    return writeOpen;
  }
  if (name === 'opendesign_studio_action') {
    const action = typeof input.action === 'string' ? input.action : '';
    const params = (input.params && typeof input.params === 'object' ? input.params : {}) as Record<string, unknown>;
    const subAction = typeof params.subAction === 'string'
      ? params.subAction
      : typeof params.action === 'string'
        ? params.action
        : typeof params.command === 'string'
          ? params.command
          : '';
    if (action === 'open_in') return readLocal;
    for (const studio of STUDIO_SPECS) {
      const op = studio.actions[action];
      if (!op) continue;
      if (op.readOnly) return readLocal;
      if (op.readOnlySubActions?.includes(subAction)) return readLocal;
      return op.approvalPolicy === 'external_action' ? writeOpen : writeLocal;
    }
    return writeOpen;
  }
  return getKernelTool(name)?.annotations;
}

export function resolveKernelEnvelope(name: string, args: unknown): ResponseEnvelopeKind {
  const input = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  if (name === 'opendesign_asset_read' && input.action === 'read') return 'multimodal_blocks';
  if (name === 'opendesign_publish' && input.target === 'local_market') return 'playable_url';
  if (name === 'opendesign_project_read' || name === 'opendesign_project_write' || name === 'opendesign_present') {
    if (input.studio === 'game') return 'playable_url';
  }
  if (name === 'opendesign_studio_action' && typeof input.studio === 'string' && typeof input.action === 'string') {
    return findStudioOperation(input.studio, 'actions', input.action)?.responseEnvelope ?? 'json';
  }
  return 'json';
}

export function kernelInstructions(): string {
  return [
    'You are connected to OpenDesign (unified Game, Design, Motion, and Media workspace).',
    'Use only the 15 base opendesign_* tools (plus negotiated MCP Apps if present).',
    'Call opendesign_discover(target=workspace|studios|capabilities) to inspect active studios, schemas, and live capabilities.',
    'Use opendesign_catalog(kind=workflows) or resources/read(opendesign://workflow/<domain>/start) to load specialist workflows on demand.',
    'Respect concurrency locks declared by StudioSpec.filePolicy and reuse stable requestId values on retries—never resubmit paid jobs with a new requestId.',
    'Never ask users for WeChat upload private key text or local key paths; never hard-delete projects.',
  ].join(' ');
}

/**
 * Deterministic CI hard-gate evaluator for OpenDesign Kernel v2.
 * Enforces: <= 15 base tools, <= 4.5 KB single tool, <= 700 / <= 1200 tiered descriptions, <= 28 KB total payload.
 */
export function evaluateKernelGates(tools: readonly KernelToolDefinition[] = OPENDESIGN_KERNEL_TOOLS): KernelGateReport {
  const violations: KernelGateViolation[] = [];
  const redlineSet = new Set<string>(KERNEL_GATE_LIMITS.redlineTools);
  const perTool: KernelGateReport['perTool'] = [];
  let maxSingleToolBytes = 0;

  const encoder = new TextEncoder();
  const totalPayloadBytes = encoder.encode(JSON.stringify(tools)).byteLength;

  if (tools.length > KERNEL_GATE_LIMITS.maxBaseTools) {
    violations.push({
      rule: 'max_base_tools',
      actual: tools.length,
      limit: KERNEL_GATE_LIMITS.maxBaseTools,
      detail: `Base Kernel tool count (${tools.length}) exceeds hard cap (${KERNEL_GATE_LIMITS.maxBaseTools})`,
    });
  }

  for (const tool of tools) {
    const bytes = encoder.encode(JSON.stringify(tool)).byteLength;
    if (bytes > maxSingleToolBytes) maxSingleToolBytes = bytes;
    const isRedline = redlineSet.has(tool.name);
    const descriptionLimit = isRedline
      ? KERNEL_GATE_LIMITS.maxRedlineDescriptionChars
      : KERNEL_GATE_LIMITS.maxRegularDescriptionChars;
    const descriptionChars = tool.description.length;

    perTool.push({
      name: tool.name,
      bytes,
      descriptionChars,
      descriptionLimit,
      isRedline,
    });

    if (bytes > KERNEL_GATE_LIMITS.maxSingleToolBytes) {
      violations.push({
        rule: 'max_single_tool_bytes',
        tool: tool.name,
        actual: bytes,
        limit: KERNEL_GATE_LIMITS.maxSingleToolBytes,
        detail: `${tool.name} payload (${bytes} B) exceeds single-tool hard cap (${KERNEL_GATE_LIMITS.maxSingleToolBytes} B)`,
      });
    }
    if (descriptionChars > descriptionLimit) {
      violations.push({
        rule: 'max_description_chars',
        tool: tool.name,
        actual: descriptionChars,
        limit: descriptionLimit,
        detail: `${tool.name} description (${descriptionChars} chars) exceeds ${isRedline ? 'redline' : 'regular'} limit (${descriptionLimit} chars)`,
      });
    }
  }

  if (totalPayloadBytes > KERNEL_GATE_LIMITS.maxTotalPayloadBytes) {
    violations.push({
      rule: 'max_total_payload_bytes',
      actual: totalPayloadBytes,
      limit: KERNEL_GATE_LIMITS.maxTotalPayloadBytes,
      detail: `Total tools/list payload (${totalPayloadBytes} B) exceeds hard cap (${KERNEL_GATE_LIMITS.maxTotalPayloadBytes} B)`,
    });
  }

  return {
    ok: violations.length === 0,
    baseToolCount: tools.length,
    totalPayloadBytes,
    maxSingleToolBytes,
    perTool,
    violations,
  };
}
