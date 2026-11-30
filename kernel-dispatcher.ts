/**
 * Parallel Thin Adapter for OpenDesign Kernel v2 (15 O(1) tools).
 * Dispatches directly to Domain Services (Game, Design, Motion, Capability Center, Catalog, Automation)
 * with ZERO double-hop through legacy MCP tool wrappers.
 */
import type { WorkspaceStore } from './workspace.ts';
import type { Phase1Service } from './phase1.ts';
import type { HostContext } from './tracking/host.ts';
import type { McpChannel } from './gateway/media-use.ts';
import { dispatchGameTool, gameProjectsFor } from './game-projects.ts';
import { designProjectsFor, dispatchDesignTool } from './design-projects.ts';
import { assetManage, capabilityDiscover, capabilityRun, jobManage } from './gateway/capability-center.ts';
import { AssetLibrary } from './gateway/asset-library.ts';
import { brandKitOperation } from './gateway/brand-kit-operation.ts';
import { brandKitsFor } from './gateway/brand-kits.ts';
import { webPublishOperation } from './gateway/web-publish-ops.ts';
import { scenarioOperation, scenarioRunsFor } from './gateway/scenario-runs.ts';
import { contentBatchOperation, contentBatchesFor } from './gateway/content-batch.ts';
import { triggerOperation, triggersFor } from './gateway/triggers.ts';
import { createAutomationHost } from './gateway/automation-host.ts';
import { assetOperation } from './gateway/asset-operations.ts';
import { projectArchive } from './project-archive.ts';
import { explorePreview, providerSettingsPreview, templateLibraryPreview } from './shared/workspace-url.ts';
import { describeStudio, getStudioSpec, summarizeStudioSpecs } from './shared/registries/studio-registry.ts';
import { dispatchCatalogQuery } from './catalog-service.ts';
import { getKernelTool } from './shared/opendesign-kernel-tools.ts';
import { normalizeToolInput, validateInput } from './shared/phase1-tools.ts';
import { ToolInputError } from './shared/tool-input-error.ts';

export type KernelDispatchOptions = {
  host?: HostContext;
  channel?: 'gui' | 'mcp';
  mcpChannel?: McpChannel;
  attributeEntry?: boolean;
  emitUpgradeLinkResult?: boolean;
  /** Optional injectable capability executor override for isolated dryRun/billing tests. */
  capabilityRunExecutor?: typeof capabilityRun;
};

type StudioId = 'game' | 'design' | 'motion';

const AUTOMATION_SCHEMAS = Object.freeze({
  batch: {
    commands: ['create', 'list', 'get', 'start', 'pause', 'resume', 'cancel', 'retry_failed', 'export'],
    summary: 'Create and run multi-item content batches across Design, Motion, and Media.',
  },
  trigger: {
    commands: ['create', 'list', 'get', 'update', 'delete', 'fire', 'runs'],
    summary: 'Register webhook or scheduled automation triggers with run history.',
  },
  scenario: {
    commands: ['list', 'get', 'run', 'status', 'runs'],
    summary: 'Execute multi-step product/marketing workflow scenarios.',
  },
});

function schemaRecoveryError(
  message: string,
  code: string,
  extra: { expectedSchema?: unknown; requiredLockFields?: readonly string[]; availableActions?: string[]; retrySafe?: boolean } = {},
) {
  return Object.assign(new Error(`${code}: ${message}`), {
    code,
    applied: false,
    ...extra,
  });
}

function requireExplicitStudio(studio: unknown, toolName: string): StudioId {
  if (studio === 'game' || studio === 'design' || studio === 'motion') return studio;
  throw new ToolInputError(
    `Explicit studio ("game" | "design" | "motion") is required for ${toolName}; cross-studio reverse lookup by projectId is disabled.`,
    'studio',
    'missing',
  );
}

const FLAT_CREATE_FIELDS_BY_STUDIO: Readonly<Record<StudioId, readonly string[]>> = {
  game: ['prompt', 'genre', 'style', 'setting', 'orientation', 'playableAd', 'multiplayer'],
  design: ['scenario', 'title', 'templateId', 'designSystemId'],
  motion: ['projectType', 'title', 'requirements', 'namingLanguage', 'sessionId', 'templateId', 'referenceVideoId', 'referenceUrl'],
};

const FLAT_VERIFY_FIELDS = [
  'clients',
  'players',
  'durationMs',
  'maxTicks',
  'room',
  'movementThreshold',
  'expectedPhase',
  'waitForReadyMs',
  'scripts',
] as const;

const FLAT_WECHAT_FIELDS = ['appid', 'step', 'version', 'desc', 'confirmMissing', 'present'] as const;
const WECHAT_SUB_ACTIONS = new Set(['status', 'set_appid', 'confirm', 'confirm_upload', 'ip_check', 'preview', 'upload']);

export async function dispatchKernelTool(
  phase1: Phase1Service,
  name: string,
  rawArgs: unknown,
  options: KernelDispatchOptions = {},
): Promise<unknown> {
  const definition = getKernelTool(name);
  if (!definition) throw new Error('MCP_TOOL_NOT_EXPOSED: ' + name);

  const normalized = normalizeToolInput(definition.inputSchema, rawArgs ?? {});
  validateInput(definition.inputSchema, normalized);
  const args = (normalized && typeof normalized === 'object' ? normalized : {}) as Record<string, any>;

  const store = phase1.store;
  const origin = phase1.context.origin();
  const host = options.host;
  const channel = options.channel ?? 'mcp';
  const mcpChannel = options.mcpChannel ?? 'mcp_stdio';
  const emitUpgradeLinkResult = options.emitUpgradeLinkResult ?? true;
  const tracking = phase1.context.tracking;

  switch (name) {
    case 'opendesign_discover': {
      const target = args.target as string;
      const action = (args.action as string | undefined) ?? 'list';
      if (target === 'studios') {
        if (action === 'describe' || args.id) {
          if (!args.id) {
            throw schemaRecoveryError('Provide id ("game" | "design" | "motion") for studios describe', 'INVALID_ARGUMENT', {
              expectedSchema: { id: { enum: ['game', 'design', 'motion'] }, operation: { type: 'string' } },
            });
          }
          const detail = describeStudio(args.id);
          if (!detail) throw schemaRecoveryError(`Unknown studio "${args.id}"`, 'NOT_FOUND');
          if (args.operation) {
            const op = detail.actions.find(a => a.id === args.operation) ?? detail.verifiers.find(v => v.id === args.operation);
            if (!op) {
              throw schemaRecoveryError(`Unknown operation "${args.operation}" on studio "${args.id}"`, 'NOT_FOUND', {
                availableActions: [...detail.verifiers.map(v => v.id), ...detail.actions.map(a => a.id)],
              });
            }
            return { studio: args.id, operation: op };
          }
          return detail;
        }
        return { target: 'studios', studios: summarizeStudioSpecs() };
      }
      if (target === 'capabilities') {
        return capabilityDiscover(
          store,
          {
            action,
            ...(args.id ? { capabilityId: args.id } : {}),
            ...(args.options ? { options: args.options } : {}),
            ...(args.parameters ? { parameters: args.parameters } : {}),
            ...(args.model ? { model: args.model } : {}),
            ...(args.includeComingSoon !== undefined ? { includeComingSoon: args.includeComingSoon } : {}),
          },
          tracking,
          channel,
          host,
          mcpChannel,
        );
      }
      if (target === 'providers') {
        return capabilityDiscover(
          store,
          {
            action: 'providers',
            ...(args.provider || args.id ? { provider: args.provider ?? args.id } : {}),
            ...(args.refresh !== undefined ? { refresh: args.refresh } : {}),
          },
          tracking,
          channel,
          host,
          mcpChannel,
        );
      }
      if (target === 'models') {
        return capabilityDiscover(
          store,
          {
            action: 'models',
            ...(args.provider ? { provider: args.provider } : {}),
            ...(args.modality ? { modality: args.modality } : {}),
            ...(args.query ? { query: args.query } : {}),
            ...(args.offset !== undefined ? { offset: args.offset } : {}),
            ...(args.limit !== undefined ? { limit: args.limit } : {}),
          },
          tracking,
          channel,
          host,
          mcpChannel,
        );
      }
      if (target === 'automation') {
        if (args.id && Object.hasOwn(AUTOMATION_SCHEMAS, args.id)) {
          const entry = AUTOMATION_SCHEMAS[args.id as keyof typeof AUTOMATION_SCHEMAS];
          return { target: 'automation', kind: args.id, ...entry };
        }
        return { target: 'automation', kinds: AUTOMATION_SCHEMAS };
      }
      // target === 'workspace'
      const [gamesCatalog, designList, motionList, assetList] = await Promise.all([
        gameProjectsFor(store.directory).catalog().catch(() => ({ games: [] })),
        designProjectsFor(store.directory).list().catch(() => []),
        phase1.motion.listProjects({}).catch(() => ({ projects: [] })),
        new AssetLibrary(store).list({ limit: 1 }).catch(() => ({ total: 0 })),
      ]);
      const ownedGames = (gamesCatalog.games ?? []).filter((g: any) => g.source !== 'template');
      return {
        target: 'workspace',
        server: 'opendesign',
        kernelVersion: 2,
        dataDirectory: store.directory,
        studios: summarizeStudioSpecs().map(s => ({ id: s.id, title: s.title, workflow: s.workflow.startUri })),
        counts: {
          games: ownedGames.length,
          gameTemplates: (gamesCatalog.games ?? []).length - ownedGames.length,
          designProjects: Array.isArray(designList) ? designList.length : 0,
          motionProjects: motionList.projects?.length ?? 0,
          assets: typeof (assetList as any)?.total === 'number' ? (assetList as any).total : 0,
        },
      };
    }

    case 'opendesign_catalog': {
      return dispatchCatalogQuery(store, args as any, {
        origin,
        tracking,
        importAssets: (input, opts) => phase1.motion.importAssets(input, opts),
      });
    }

    case 'opendesign_project_read': {
      const action = args.action as 'list' | 'get' | 'versions';
      if (action === 'list') {
        if (args.studio === 'game') {
          const catalog = await gameProjectsFor(store.directory).catalog();
          return { studio: 'game', dataDirectory: store.directory, games: catalog.games };
        }
        if (args.studio === 'design') {
          return dispatchDesignTool('motion_design_project', { action: 'list', trashed: args.trashed }, store.directory, origin);
        }
        if (args.studio === 'motion') {
          return phase1.motion.listProjects({ sessionId: args.sessionId, trashed: args.trashed, cursor: args.cursor });
        }
        const [gameCat, designProjects, motionProjects] = await Promise.all([
          gameProjectsFor(store.directory).catalog(),
          dispatchDesignTool('motion_design_project', { action: 'list', trashed: args.trashed }, store.directory, origin),
          phase1.motion.listProjects({ sessionId: args.sessionId, trashed: args.trashed, cursor: args.cursor }),
        ]);
        return {
          dataDirectory: store.directory,
          studios: {
            game: { games: (gameCat.games ?? []).filter((g: any) => g.source !== 'template') },
            design: designProjects,
            motion: motionProjects,
          },
        };
      }

      if (!args.projectId) {
        throw new ToolInputError(`projectId is required for action=${action}`, 'projectId', 'missing');
      }
      const studio = requireExplicitStudio(args.studio, `opendesign_project_read(action=${action})`);
      const spec = getStudioSpec(studio)!;

      if (action === 'versions') {
        if (!spec.versioning.supported) {
          throw schemaRecoveryError(`Studio "${studio}" does not use snapshot versions.`, 'VERSIONING_NOT_SUPPORTED');
        }
        if (studio === 'design') {
          return dispatchDesignTool('motion_design_edit', { action: 'list_versions', projectId: args.projectId, cursor: args.cursor }, store.directory, origin);
        }
        return phase1.motion.listVersions(args.projectId, { cursor: args.cursor });
      }

      // action === 'get'
      if (studio === 'game') {
        const result = await dispatchGameTool('motion_game_get', { id: args.projectId }, store.directory, phase1.runtimeRoot);
        return { ...(result as Record<string, unknown>), studio: 'game', filePolicy: spec.filePolicy };
      }
      if (studio === 'design') {
        const result = await dispatchDesignTool('motion_design_project', { action: 'get', projectId: args.projectId }, store.directory, origin);
        return { ...(result as Record<string, unknown>), studio: 'design', filePolicy: spec.filePolicy };
      }
      const result = await phase1.motion.detail(args.projectId, {
        expectedRevision: args.expectedRevision,
        exportJobId: args.exportJobId,
      });
      return { ...result, studio: 'motion', filePolicy: spec.filePolicy };
    }

    case 'opendesign_file_read': {
      const studio = requireExplicitStudio(args.studio, 'opendesign_file_read');
      if (!args.path) {
        if (studio === 'game') {
          const card: any = await dispatchGameTool('motion_game_get', { id: args.projectId }, store.directory, phase1.runtimeRoot);
          return { studio, projectId: args.projectId, files: card.files ?? [] };
        }
        if (studio === 'design') {
          const detail: any = await dispatchDesignTool('motion_design_project', { action: 'get', projectId: args.projectId }, store.directory, origin);
          return { studio, projectId: args.projectId, files: detail.files ?? detail.project?.files ?? [] };
        }
        const detail = await phase1.motion.detail(args.projectId);
        return { studio, projectId: args.projectId, files: detail.project?.files ?? [] };
      }
      if (studio === 'game') {
        return dispatchGameTool('motion_game_read_file', { id: args.projectId, path: args.path }, store.directory, phase1.runtimeRoot);
      }
      if (studio === 'design') {
        return dispatchDesignTool(
          'motion_design_edit',
          { action: 'read_file', projectId: args.projectId, path: args.path, offset: args.offset, limit: args.length },
          store.directory,
          origin,
        );
      }
      return {
        studio: 'motion',
        projectId: args.projectId,
        file: await phase1.motion.readFileSlice(args.projectId, { path: args.path, offset: args.offset, length: args.length }),
      };
    }

    case 'opendesign_asset_read': {
      if (args.action === 'brand_kit_list' || args.action === 'brand_kit_get') {
        const command = args.action === 'brand_kit_list' ? 'list' : 'get';
        return brandKitOperation(brandKitsFor(store.directory), { command, ...(args.kitId ? { kitId: args.kitId } : {}) }, origin);
      }
      return assetManage(
        store,
        {
          action: args.action,
          ...(args.assetId ? { assetId: args.assetId } : {}),
          ...(args.versionId ? { versionId: args.versionId } : {}),
          ...(args.modality ? { modality: args.modality } : {}),
          ...(args.query ? { query: args.query } : {}),
          ...(args.timestamps ? { timestamps: args.timestamps } : {}),
          ...(args.offset !== undefined ? { offset: args.offset } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        },
        (input, opts) => phase1.motion.importAssets(input, opts),
        origin,
        tracking,
      );
    }

    case 'opendesign_verify': {
      const studio = requireExplicitStudio(args.studio, 'opendesign_verify');
      const spec = getStudioSpec(studio)!;
      const verifier = args.verifier as string;
      const op = spec.verifiers[verifier];
      if (!op) {
        throw schemaRecoveryError(
          `Verifier "${verifier}" is not supported by studio "${studio}".`,
          'INVALID_VERIFIER',
          { availableActions: Object.keys(spec.verifiers) },
        );
      }
      const nestedParams = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, unknown>;
      const flatParams: Record<string, unknown> = {};
      for (const key of FLAT_VERIFY_FIELDS) {
        if (args[key] !== undefined) flatParams[key] = args[key];
      }
      const params: Record<string, unknown> = { ...nestedParams, ...flatParams };
      if (studio === 'game') {
        if (verifier === 'validate') return dispatchGameTool('motion_game_validate', { id: args.projectId }, store.directory, phase1.runtimeRoot);
        if (verifier === 'simulate') return dispatchGameTool('motion_game_simulate', { id: args.projectId, ...params }, store.directory, phase1.runtimeRoot);
        return dispatchGameTool('motion_game_playtest', { id: args.projectId, ...params }, store.directory, phase1.runtimeRoot);
      }
      if (studio === 'motion') {
        return phase1.motion.verifyProject(args.projectId, verifier as 'lint' | 'info');
      }
      // studio === 'design' check
      const detail: any = await dispatchDesignTool('motion_design_project', { action: 'get', projectId: args.projectId }, store.directory, origin);
      const files: Array<{ path: string }> = detail.files ?? detail.project?.files ?? [];
      const entry = detail.project?.entry ?? 'index.html';
      const hasEntry = files.some(f => f.path === entry);
      return {
        studio: 'design',
        projectId: args.projectId,
        verifier: 'check',
        ok: hasEntry,
        entry,
        fileCount: files.length,
        revision: detail.revision ?? detail.project?.revision,
        ...(hasEntry ? {} : { errors: [`Entry file "${entry}" is missing`] }),
      };
    }

    case 'opendesign_project_write': {
      const action = args.action as string;
      if (action === 'delete') {
        throw schemaRecoveryError('Hard delete is disallowed via MCP; use reversible action="archive" instead.', 'DESTRUCTIVE_DELETE_NOT_ALLOWED');
      }
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;

      if (action === 'create') {
        const studio = requireExplicitStudio(args.studio, 'opendesign_project_write(action=create)');
        const spec = getStudioSpec(studio)!;
        const flatCreate: Record<string, unknown> = {};
        for (const key of FLAT_CREATE_FIELDS_BY_STUDIO[studio]) {
          if (args[key] !== undefined) flatCreate[key] = args[key];
        }
        const merged: Record<string, any> = {
          ...params,
          ...flatCreate,
        };
        try {
          validateInput(spec.createConfigSchema, merged);
        } catch (err) {
          throw schemaRecoveryError(err instanceof Error ? err.message : String(err), 'INVALID_CREATE_PARAMS', {
            expectedSchema: spec.createConfigSchema,
          });
        }
        if (studio === 'game') {
          return phase1.runSerialized(async () => {
            const created: any = await dispatchGameTool('motion_game_create', merged, store.directory, phase1.runtimeRoot);
            const createdId = created?.id ?? created?.game?.id;
            const requestedTitle = typeof args.title === 'string' ? args.title : typeof params.title === 'string' ? params.title : '';
            if (requestedTitle.trim() && createdId) {
              const trimmed = requestedTitle.trim();
              await dispatchGameTool('motion_game_update_meta', { id: createdId, title: trimmed }, store.directory, phase1.runtimeRoot);
              if (created.game && typeof created.game === 'object') created.game.title = trimmed;
              created.title = trimmed;
            }
            return { ...(created as Record<string, unknown>), studio: 'game', filePolicy: spec.filePolicy };
          });
        }
        if (studio === 'design') {
          return phase1.runSerialized(async () => {
            const created = await dispatchDesignTool(
              'motion_design_project',
              { action: 'create', requestId: args.requestId, ...merged },
              store.directory,
              origin,
            );
            return { ...(created as Record<string, unknown>), studio: 'design', filePolicy: spec.filePolicy };
          });
        }
        // studio === 'motion'
        if (!args.requestId) {
          throw schemaRecoveryError('requestId is required when creating a Motion project', 'INVALID_ARGUMENT', {
            expectedSchema: { requestId: 'stable string id', ...spec.createConfigSchema },
          });
        }
        return phase1.runSerialized(async () => {
          const created = await phase1.motion.createProject({ requestId: args.requestId, ...merged });
          return { ...created, studio: 'motion', filePolicy: spec.filePolicy };
        });
      }

      if (!args.projectId) throw new ToolInputError(`projectId is required for action=${action}`, 'projectId', 'missing');
      const studio = requireExplicitStudio(args.studio, `opendesign_project_write(action=${action})`);

      if (action === 'set_status') {
        if (studio !== 'game') throw schemaRecoveryError(`set_status is only supported for game studio (got "${studio}")`, 'INVALID_ARGUMENT');
        if (!args.status) throw new ToolInputError('status is required for set_status', 'status', 'missing');
        return phase1.runSerialized(() => dispatchGameTool('motion_game_set_status', { id: args.projectId, status: args.status }, store.directory, phase1.runtimeRoot));
      }

      if (action === 'update_meta') {
        if (studio === 'game') {
          return phase1.runSerialized(() => dispatchGameTool('motion_game_update_meta', { id: args.projectId, ...(args.title ? { title: args.title } : {}), ...params }, store.directory, phase1.runtimeRoot));
        }
        if (studio === 'design') {
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_project', { action: 'rename', projectId: args.projectId, requestId: args.requestId, title: args.title ?? params.title, expectedTitle: params.expectedTitle }, store.directory, origin));
        }
        return phase1.runSerialized(() => phase1.motion.manageProject({ action: 'rename', projectId: args.projectId, requestId: args.requestId, title: args.title ?? params.title, expectedTitle: params.expectedTitle }));
      }

      if (action === 'duplicate') {
        if (studio === 'game') {
          return phase1.runSerialized(() => gameProjectsFor(store.directory).remix(args.projectId, params));
        }
        if (studio === 'design') {
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_project', { action: 'duplicate', projectId: args.projectId, requestId: args.requestId, title: args.title ?? params.title }, store.directory, origin));
        }
        return phase1.runSerialized(() => phase1.motion.manageProject({ action: 'duplicate', projectId: args.projectId, requestId: args.requestId, title: args.title ?? params.title, revision: params.revision }));
      }

      if (action === 'archive' || action === 'restore') {
        const mapped = action === 'archive' ? 'trash' : 'restore';
        if (studio === 'design') {
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_project', { action: mapped, projectId: args.projectId, requestId: args.requestId }, store.directory, origin));
        }
        if (studio === 'motion') {
          return phase1.runSerialized(() => phase1.motion.manageProject({ action: mapped, projectId: args.projectId, requestId: args.requestId }));
        }
        throw schemaRecoveryError('Game studio does not support archive/restore via project_write.', 'UNSUPPORTED_OPERATION');
      }

      if (action === 'restore_version') {
        const versionId = args.versionId ?? params.versionId;
        if (!versionId) throw new ToolInputError('versionId is required for restore_version', 'versionId', 'missing');
        if (studio === 'design') {
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_edit', {
            action: 'restore_version',
            projectId: args.projectId,
            requestId: args.requestId,
            expectedRevision: args.expectedRevision ?? params.expectedRevision,
            versionId,
          }, store.directory, origin));
        }
        if (studio === 'motion') {
          return phase1.runSerialized(() => phase1.motion.restoreVersion({
            projectId: args.projectId,
            requestId: args.requestId,
            versionId,
            expectedRevision: args.expectedRevision ?? params.expectedRevision,
            expectedVersionId: args.expectedVersionId ?? params.expectedVersionId,
            presentation: params.presentation,
          }));
        }
        throw schemaRecoveryError('Game studio does not support snapshot restore_version.', 'VERSIONING_NOT_SUPPORTED');
      }

      throw new Error('UNSUPPORTED_ACTION: ' + action);
    }

    case 'opendesign_file_write': {
      const studio = requireExplicitStudio(args.studio, 'opendesign_file_write');
      const spec = getStudioSpec(studio)!;
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;

      // Enforce declarative filePolicy concurrency locks upfront with explicit lock hints
      if (args.action === 'write') {
        const missingLocks = spec.filePolicy.requiredLockFields.filter(field => !args[field] && !params[field]);
        if (missingLocks.length > 0) {
          throw schemaRecoveryError(
            `Studio "${studio}" requires concurrency lock field(s) [${missingLocks.join(', ')}]. Read the project with opendesign_project_read(action="get") first.`,
            'VERSION_CONFLICT',
            { requiredLockFields: spec.filePolicy.requiredLockFields },
          );
        }
        if (studio === 'game') {
          return phase1.runSerialized(async () => {
            const res = await dispatchGameTool('motion_game_write_files', { id: args.projectId, files: args.files }, store.directory, phase1.runtimeRoot);
            return { ...(res as Record<string, unknown>), studio: 'game', filePolicy: spec.filePolicy };
          });
        }
        if (studio === 'design') {
          return phase1.runSerialized(async () => {
            const res = await dispatchDesignTool(
              'motion_design_edit',
              {
                action: 'write',
                projectId: args.projectId,
                requestId: args.requestId,
                expectedRevision: args.expectedRevision ?? params.expectedRevision,
                files: args.files,
                deletes: args.deletes,
                entry: args.entry,
                summary: args.summary,
              },
              store.directory,
              origin,
              ref => new AssetLibrary(store).resolve(ref),
            );
            return { ...(res as Record<string, unknown>), studio: 'design', filePolicy: spec.filePolicy };
          });
        }
        return phase1.runSerialized(async () => {
          const res = await phase1.motion.editProject({
            projectId: args.projectId,
            requestId: args.requestId,
            expectedRevision: args.expectedRevision ?? params.expectedRevision,
            expectedVersionId: args.expectedVersionId ?? params.expectedVersionId,
            files: args.files,
            summary: args.summary,
            ...params,
          });
          return { ...res, studio: 'motion', filePolicy: spec.filePolicy };
        });
      }

      // action === 'import_asset'
      if (studio === 'design') {
        if (!args.expectedRevision && !params.expectedRevision) {
          throw schemaRecoveryError('Design asset import requires expectedRevision.', 'VERSION_CONFLICT', {
            requiredLockFields: ['expectedRevision'],
          });
        }
        return phase1.runSerialized(() => dispatchDesignTool(
          'motion_design_edit',
          {
            action: 'import_asset',
            projectId: args.projectId,
            requestId: args.requestId,
            expectedRevision: args.expectedRevision ?? params.expectedRevision,
            assetId: args.assetId ?? params.assetId,
            versionId: args.versionId ?? params.versionId,
            path: args.path ?? params.path,
          },
          store.directory,
          origin,
          ref => new AssetLibrary(store).resolve(ref),
        ));
      }
      if (studio === 'motion') {
        if (args.items?.length) {
          return phase1.runSerialized(() => phase1.motion.importAssets({
            projectId: args.projectId,
            requestId: args.requestId,
            items: args.items,
          }));
        }
        return phase1.runSerialized(() => assetManage(
          store,
          {
            action: 'import_to_project',
            projectId: args.projectId,
            requestId: args.requestId,
            assetId: args.assetId ?? params.assetId,
            versionId: args.versionId ?? params.versionId,
            ...params,
          },
          (input, opts) => phase1.motion.importAssets(input, opts),
          origin,
          tracking,
        ));
      }
      throw schemaRecoveryError('Game assets are copied directly into the game directory or fetched via opendesign_asset_write.', 'UNSUPPORTED_OPERATION');
    }

    case 'opendesign_asset_write': {
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;
      if (args.action === 'brand_kit_write') {
        return phase1.runSerialized(() => brandKitOperation(brandKitsFor(store.directory), { requestId: args.requestId, ...params }, origin));
      }
      if (args.action === 'acquire_catalog') {
        return phase1.runSerialized(() => assetManage(
          store,
          {
            action: 'acquire_model',
            requestId: args.requestId,
            catalogId: args.catalogId ?? params.catalogId,
            dimension: args.dimension ?? params.dimension,
            ...params,
          },
          (input, opts) => phase1.motion.importAssets(input, opts),
          origin,
          tracking,
        ));
      }
      return phase1.runSerialized(() => assetManage(
        store,
        {
          action: args.action,
          requestId: args.requestId,
          ...(args.assetId ? { assetId: args.assetId } : {}),
          ...(args.sourcePath ? { sourcePath: args.sourcePath } : {}),
          ...(args.name ? { name: args.name } : {}),
          ...params,
        },
        (input, opts) => phase1.motion.importAssets(input, opts),
        origin,
        tracking,
      ));
    }

    case 'opendesign_studio_action': {
      const action = args.action as string;
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;
      const studio = requireExplicitStudio(args.studio, 'opendesign_studio_action');
      const spec = getStudioSpec(studio)!;
      const opSpec = spec.actions[action];
      if (!opSpec) {
        throw schemaRecoveryError(
          action === 'wechat'
            ? 'WeChat Mini Game publishing moved to opendesign_publish(target="wechat_minigame") for a clean high-risk release boundary.'
            : `Action "${action}" is not registered on studio "${studio}".`,
          'UNKNOWN_STUDIO_ACTION',
          { availableActions: Object.keys(spec.actions) },
        );
      }

      if (studio === 'game') {
        if (action === 'capture_cover') {
          return phase1.runSerialized(() => dispatchGameTool('motion_game_capture_cover', { id: args.projectId, ...params }, store.directory, phase1.runtimeRoot));
        }
        if (action === 'trailer') {
          const sub = params.subAction ?? params.action;
          if (sub !== 'start' && sub !== 'status') {
            throw schemaRecoveryError('trailer requires params.subAction ("start" | "status")', 'INVALID_ARGUMENT', { expectedSchema: opSpec.inputSchema });
          }
          return phase1.runSerialized(() => dispatchGameTool('motion_game_trailer', { id: args.projectId, action: sub }, store.directory, phase1.runtimeRoot));
        }
      }

      if (studio === 'design') {
        if (action === 'comments') {
          const sub = params.subAction ?? params.action;
          if (!sub) {
            throw schemaRecoveryError('comments requires params.subAction ("list"|"create"|"update"|"delete")', 'INVALID_ARGUMENT', { expectedSchema: opSpec.inputSchema });
          }
          const { subAction: _s, ...rest } = params;
          try {
            return await phase1.runSerialized(() => dispatchDesignTool('motion_design_comments', { action: sub, projectId: args.projectId, requestId: args.requestId, ...rest }, store.directory, origin));
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const code = typeof (err as any)?.code === 'string' ? (err as any).code : '';
            if (
              !/VERSION_CONFLICT|REQUEST_ID_CONFLICT|NOT_FOUND/i.test(code)
              && !/VERSION_CONFLICT|REQUEST_ID_CONFLICT|NOT_FOUND/i.test(msg)
              && /INVALID_ARGUMENT|required|invalid/i.test(msg)
            ) {
              throw schemaRecoveryError(msg, 'INVALID_COMMENT_PARAMS', {
                expectedSchema: {
                  type: 'object',
                  required: ['subAction'],
                  properties: {
                    subAction: { type: 'string', enum: ['list', 'create', 'update', 'delete'] },
                    text: { type: 'string', description: 'Required for create' },
                    expectedRevision: { type: 'string', description: 'Required for mutations' },
                    requestId: { type: 'string', description: 'Stable idempotency key for mutations' },
                    anchor: {
                      type: 'object',
                      required: ['type'],
                      properties: {
                        type: { type: 'string', enum: ['element', 'region', 'document'] },
                        file: { type: 'string', description: 'e.g. index.html' },
                        viewport: { type: 'string', enum: ['desktop', 'tablet', 'mobile'] },
                        selector: { type: 'string', description: 'CSS selector when type="element"' },
                      },
                    },
                  },
                },
              });
            }
            throw err;
          }
        }
        if (action === 'export' || action === 'import' || action === 'open_in') {
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_project', { action, projectId: args.projectId, requestId: args.requestId, ...params }, store.directory, origin));
        }
      }

      if (studio === 'motion') {
        if (action === 'export') {
          const sub = params.subAction ?? params.action ?? 'request';
          const { subAction: _s, ...rest } = params;
          return phase1.runSerialized(() => phase1.motion.requestExport({ action: sub, projectId: args.projectId, requestId: args.requestId, ...rest }, host));
        }
        if (action === 'canvas') {
          return phase1.runSerialized(() => phase1.motion.editProject({
            projectId: args.projectId,
            requestId: args.requestId,
            expectedRevision: params.expectedRevision,
            expectedVersionId: params.expectedVersionId,
            summary: params.summary,
            canvas: { compositionPath: params.compositionPath, ratio: params.ratio, fit: params.fit },
          }));
        }
        if (action === 'captions') {
          return phase1.runSerialized(() => phase1.motion.captionsOperation({ projectId: args.projectId, requestId: args.requestId, ...params }));
        }
        if (action === 'work_round') {
          const sub = params.subAction ?? params.action;
          if (!sub) {
            throw schemaRecoveryError('work_round requires params.subAction', 'INVALID_ARGUMENT', { expectedSchema: opSpec.inputSchema });
          }
          const { subAction: _s, ...rest } = params;
          return phase1.runSerialized(() => phase1.motion.openPreviewOrWorkRound({ action: sub, projectId: args.projectId, requestId: args.requestId, ...rest }, host));
        }
        if (action === 'archive') {
          const sub = params.subAction ?? params.action;
          if (!sub) {
            throw schemaRecoveryError('archive requires params.subAction ("export"|"import")', 'INVALID_ARGUMENT', { expectedSchema: opSpec.inputSchema });
          }
          const { subAction: _s, ...rest } = params;
          return phase1.runSerialized(() => phase1.motion.archiveProject({ action: sub, requestId: args.requestId, ...rest }));
        }
      }

      throw schemaRecoveryError(`Unhandled studio action "${studio}.${action}"`, 'UNKNOWN_STUDIO_ACTION');
    }

    case 'opendesign_capability_run': {
      const executor = options.capabilityRunExecutor ?? capabilityRun;
      try {
        return await executor(
          store,
          { action: 'run', ...args },
          tracking,
          'mcp',
          host,
        );
      } catch (error) {
        if (error && typeof error === 'object') {
          (error as Record<string, unknown>).retrySafe = false;
        }
        throw error;
      }
    }

    case 'opendesign_job_read': {
      if (args.jobId && (args.studio === 'motion' || args.action === 'status')) {
        const maybeExport = await store.status(args.jobId).catch(() => null);
        if (maybeExport?.exportJob && args.action === 'status') {
          return { kind: 'motion_export', job: await phase1.motion.publicJob(args.jobId) };
        }
      }
      return jobManage(
        store,
        {
          action: args.action,
          ...(args.jobId ? { jobId: args.jobId } : {}),
          ...(args.requestId ? { requestId: args.requestId } : {}),
          ...(args.projectId ? { projectId: args.projectId } : {}),
          ...(args.conversationId ? { conversationId: args.conversationId } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        },
        tracking,
        channel,
        host,
        mcpChannel,
        emitUpgradeLinkResult,
      );
    }

    case 'opendesign_job_write': {
      if (args.jobId && (args.studio === 'motion' || args.action === 'cancel')) {
        const maybeExport = await store.status(args.jobId).catch(() => null);
        if (maybeExport?.exportJob && args.action === 'cancel') {
          const projectId = args.projectId ?? maybeExport.exportJob.projectId;
          return phase1.runSerialized(() => phase1.motion.cancelExport({ projectId, jobId: args.jobId, requestId: args.requestId }));
        }
      }
      return jobManage(
        store,
        {
          action: args.action,
          ...(args.jobId ? { jobId: args.jobId } : {}),
          ...(args.requestId ? { requestId: args.requestId } : {}),
          ...(args.projectId ? { projectId: args.projectId } : {}),
          ...(args.conversationId ? { conversationId: args.conversationId } : {}),
        },
        tracking,
        channel,
        host,
        mcpChannel,
        emitUpgradeLinkResult,
      );
    }

    case 'opendesign_publish': {
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;
      if (args.target === 'local_market') {
        if (!args.projectId) throw new ToolInputError('projectId is required for local_market publish', 'projectId', 'missing');
        return phase1.runSerialized(() => dispatchGameTool('motion_game_publish', { id: args.projectId }, store.directory, phase1.runtimeRoot));
      }
      if (args.target === 'wechat_minigame') {
        if (!args.projectId) throw new ToolInputError('projectId is required for wechat_minigame publish', 'projectId', 'missing');
        const sub = args.action ?? params.subAction ?? params.action;
        if (typeof sub !== 'string' || !WECHAT_SUB_ACTIONS.has(sub)) {
          throw schemaRecoveryError(
            'wechat_minigame requires action ("status"|"set_appid"|"confirm"|"confirm_upload"|"ip_check"|"preview"|"upload")',
            'INVALID_ARGUMENT',
            { availableActions: [...WECHAT_SUB_ACTIONS] },
          );
        }
        const { subAction: _s, action: _a, ...rest } = params;
        const flatWechat: Record<string, unknown> = {};
        for (const key of FLAT_WECHAT_FIELDS) {
          if (args[key] !== undefined) flatWechat[key] = args[key];
        }
        return phase1.runSerialized(() => dispatchGameTool(
          'motion_game_wechat',
          { id: args.projectId, action: sub, ...rest, ...flatWechat },
          store.directory,
          phase1.runtimeRoot,
        ));
      }
      // target === 'cloud_web'
      if (args.projectId && args.studio === 'design') {
        const designAction = args.action === 'publish' || !args.action ? 'deploy' : args.action;
        return phase1.runSerialized(() => dispatchDesignTool(
          'motion_design_project',
          { action: designAction, projectId: args.projectId, requestId: args.requestId, ...params },
          store.directory,
          origin,
        ));
      }
      const command = args.action === 'deploy' || !args.action ? 'publish' : args.action;
      return phase1.runSerialized(() => webPublishOperation(store, { command, requestId: args.requestId, ...params }, origin));
    }

    case 'opendesign_present': {
      if (args.target === 'workspace_surface') {
        const surface = args.surface as string | undefined;
        if (!surface) throw new ToolInputError('surface ("explore"|"templates"|"providers") is required for workspace_surface', 'surface', 'missing');
        if (args.entry !== undefined && surface !== 'providers') {
          throw new ToolInputError('entry is only supported when surface=providers', 'entry', 'invalid_combination');
        }
        if (surface === 'providers') {
          return providerSettingsPreview(origin, {
            embedded: args.embedded,
            presentation: args.presentation,
            entry: args.entry,
            attributeEntry: options.attributeEntry,
          });
        }
        return surface === 'explore'
          ? explorePreview(origin, { embedded: args.embedded, presentation: args.presentation })
          : templateLibraryPreview(origin, { embedded: args.embedded, presentation: args.presentation });
      }
      // target === 'artifact'
      if (args.assetId) {
        return assetManage(
          store,
          {
            action: 'present_asset',
            assetId: args.assetId,
            ...(args.versionId ? { versionId: args.versionId } : {}),
            ...(args.animation ? { animation: args.animation } : {}),
          },
          (input, opts) => phase1.motion.importAssets(input, opts),
          origin,
          tracking,
        );
      }
      if (!args.projectId && !args.sessionId) {
        throw new ToolInputError('projectId, sessionId, or assetId is required for target=artifact', 'projectId', 'missing');
      }
      const studio: StudioId = args.projectId
        ? requireExplicitStudio(args.studio, 'opendesign_present(target=artifact)')
        : (args.studio as StudioId | undefined) ?? 'motion';
      if (studio === 'design') {
        return dispatchDesignTool('motion_design_project', { action: 'open', projectId: args.projectId }, store.directory, origin);
      }
      if (studio === 'game') {
        const game: any = await dispatchGameTool('motion_game_get', { id: args.projectId }, store.directory, phase1.runtimeRoot);
        return {
          studio: 'game',
          projectId: args.projectId,
          game,
          previewUrl: `${origin}/game?id=${encodeURIComponent(args.projectId)}`,
        };
      }
      return phase1.runSerialized(() => phase1.motion.openPreviewOrWorkRound({
        action: 'open',
        projectId: args.projectId,
        sessionId: args.sessionId,
        embedded: args.embedded,
        presentation: args.presentation,
        expectedRevision: args.expectedRevision,
        expectedVersionId: args.expectedVersionId,
      }, host));
    }

    case 'opendesign_automation': {
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;
      const payload = { command: args.command, ...(args.requestId ? { requestId: args.requestId } : {}), ...params };
      if (args.kind === 'batch') {
        const automationHost = createAutomationHost({
          store,
          origin: phase1.context.origin,
          phase1: () => phase1,
          runtimeRoot: phase1.runtimeRoot,
        });
        return phase1.runSerialized(() => contentBatchOperation(contentBatchesFor(store), payload, automationHost));
      }
      if (args.kind === 'trigger') {
        const automationHost = createAutomationHost({
          store,
          origin: phase1.context.origin,
          phase1: () => phase1,
          runtimeRoot: phase1.runtimeRoot,
        });
        return phase1.runSerialized(() => triggerOperation(triggersFor(store), payload, automationHost));
      }
      return phase1.runSerialized(() => scenarioOperation(scenarioRunsFor(store, tracking), payload, {
        origin: () => phase1.context.origin(),
        assets: input => assetOperation(store, input, (i, o) => phase1.motion.importAssets(i, o), tracking, channel, host, mcpChannel, true, 'scenario'),
        design: designProjectsFor(store.directory),
        resolveAsset: ref => new AssetLibrary(store).resolve(ref),
        createMotionProject: input => phase1.motion.createProject(input),
        exportMotionArchive: input => projectArchive(store, input, phase1.runtimeRoot),
      }));
    }

    default:
      throw new Error('MCP_TOOL_NOT_EXPOSED: ' + name);
  }
}
