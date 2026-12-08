import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { PILOT_TURN_HOLD_TTL_MS } from '../contracts/pilot-turns.ts';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { workspaces } from '../db/schema/auth.ts';
import { jobs } from '../db/schema/jobs.ts';
import { trackingTurnRuns } from '../db/schema/tracking-v2.ts';
import {
  normalizeClientApp,
  normalizeStudio,
  normalizeWorkType,
  normalizeWorkspaceType,
} from '../../tracking/v2/contract.ts';
import type {
  V2AttachmentKind,
  V2BillingRoute,
  V2Caller,
  V2ExportFormat,
  V2Modality,
} from '../../tracking/v2/enums.ts';

export const DEFAULT_TURN_LOST_TIMEOUT_MS = 90 * 60_000;
export const TURN_LOST_GRACE_MS = 15 * 60_000;
export const DEFAULT_TURN_RUNS_RETENTION_DAYS = 30;
export const DEFAULT_TURN_RUNS_RETENTION_MS = DEFAULT_TURN_RUNS_RETENTION_DAYS * 24 * 60 * 60_000;

/**
 * Derives the turn lost-reconciliation cutoff so it always exceeds the configured
 * `PILOT_TURN_TIMEOUT_MINUTES` (configurable up to 24h) plus a grace buffer.
 */
export function resolveTurnLostTimeoutMs(pilotTurnTimeoutMinutes?: number): number {
  if (
    typeof pilotTurnTimeoutMinutes === 'number' &&
    Number.isFinite(pilotTurnTimeoutMinutes) &&
    pilotTurnTimeoutMinutes > 0
  ) {
    return Math.max(DEFAULT_TURN_LOST_TIMEOUT_MS, pilotTurnTimeoutMinutes * 60_000 + TURN_LOST_GRACE_MS);
  }
  return DEFAULT_TURN_LOST_TIMEOUT_MS;
}

export interface ReconcileLostTasksOptions {
  readonly db: Database;
  readonly cloudTracking: CloudTrackingHandle;
  /** Default 90 minutes; callers must pass `resolveTurnLostTimeoutMs(config.PILOT_TURN_TIMEOUT_MINUTES)`. */
  readonly turnLostTimeoutMs?: number;
  /** Default 60 minutes for stuck queued/running media_generate jobs. */
  readonly generationLostTimeoutMs?: number;
  /** Default 60 minutes for stuck queued/running export_render jobs. */
  readonly exportLostTimeoutMs?: number;
  /** Default 30 days retention for settled/lost rows in `tracking_turn_runs` to bound table size. */
  readonly turnRunsRetentionMs?: number;
  readonly now?: Date;
}

export interface ReconcileLostTasksResult {
  turnsLost: number;
  generationsLost: number;
  exportsLost: number;
  turnsPruned: number;
}

function readString(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function readPositiveInt(obj: Record<string, unknown>, key: string, fallback = 1): number {
  const val = obj[key];
  return typeof val === 'number' && Number.isInteger(val) && val >= 1 ? val : fallback;
}

function normalizeCaller(raw: string | undefined): V2Caller {
  if (raw === 'user' || raw === 'own_agent' || raw === 'external_client') return raw;
  return 'user';
}

function normalizeModality(raw: string | undefined): V2Modality {
  if (raw === 'image' || raw === 'video' || raw === 'audio' || raw === '3d') return raw;
  return 'image';
}

function normalizeBillingRoute(raw: string | undefined): V2BillingRoute {
  return raw === 'byok' ? 'byok' : 'platform';
}

function normalizeExportFormat(raw: string | undefined): V2ExportFormat {
  const allowed: readonly V2ExportFormat[] = [
    'mp4',
    'webm',
    'gif',
    'pptx',
    'pdf',
    'png',
    'html_bundle',
    'wechat_package',
    'playable_ad',
    'source_zip',
  ];
  return raw && (allowed as readonly string[]).includes(raw) ? (raw as V2ExportFormat) : 'mp4';
}

/**
 * P1 Asynchronous Timeout `lost` Reconciliation.
 *
 * Strictly scoped to the 3 v2 server process events eligible for `outcome = 'lost'`:
 * - `turn_finished`
 * - `generation_finished`
 * - `export_finished`
 *
 * NEVER reconciles `signin_finished`, `checkout_finished`, or client `work_load_finished`.
 * Uses atomic conditional DB updates (`WHERE state IN (...) RETURNING`) plus deterministic
 * `event_id` so concurrent pods never double-emit.
 */
export async function reconcileLostCloudTasks(
  options: ReconcileLostTasksOptions,
): Promise<ReconcileLostTasksResult> {
  const now = options.now ?? new Date();
  const turnCutoff = new Date(now.getTime() - (options.turnLostTimeoutMs ?? DEFAULT_TURN_LOST_TIMEOUT_MS));
  const activeLeaseCutoff = new Date(now.getTime() - PILOT_TURN_HOLD_TTL_MS);
  const generationCutoff = new Date(now.getTime() - (options.generationLostTimeoutMs ?? 60 * 60_000));
  const exportCutoff = new Date(now.getTime() - (options.exportLostTimeoutMs ?? 60 * 60_000));

  let turnsLost = 0;
  let generationsLost = 0;
  let exportsLost = 0;

  // 1. Reconcile orphaned in-flight turns -> turn_finished(outcome='lost')
  //    Skip any turn whose conversation currently holds a live heartbeat lease in `agent_turns`.
  const lostTurns = await options.db
    .update(trackingTurnRuns)
    .set(asUpdate(trackingTurnRuns, { status: 'lost', settledAt: now }))
    .where(
      and(
        eq(trackingTurnRuns.status, 'running'),
        lt(trackingTurnRuns.heartbeatAt, turnCutoff),
        sql`NOT EXISTS (
          SELECT 1
          FROM agent_turns AS at
          WHERE at.chat_id = tracking_turn_runs.chat_id
            AND at.holder IS NOT NULL
            AND at.heartbeat_at >= ${activeLeaseCutoff}
        )`,
      ),
    )
    .returning();

  for (const row of lostTurns) {
    const durationMs = Math.max(0, Math.round(now.getTime() - row.startedAt.getTime()));
    const kinds = (row.attachmentKinds ?? []).filter((k): k is V2AttachmentKind =>
      ['file', 'folder', 'browser_annotation', 'runtime_errors', 'work_project', 'asset'].includes(k),
    );
    const ok = options.cloudTracking.trackTurnFinished(
      {
        accountId: row.accountId,
        workspaceId: row.workspaceId,
        workspaceType: normalizeWorkspaceType(row.workspaceType),
        studio: normalizeStudio(row.studio),
        workType: normalizeWorkType(row.workType),
        surface: 'cloud_web',
        traceId: row.traceId,
      },
      {
        turn_id: row.turnId,
        chat_id: row.chatId,
        ...(row.workId ? { work_id: row.workId } : {}),
        turn_index: row.turnIndex,
        outcome: 'lost',
        is_work_modified: false,
        is_usable_after_turn: row.isWorkUsableBeforeTurn,
        is_work_usable_before_turn: row.isWorkUsableBeforeTurn,
        duration_ms: durationMs,
        tool_call_count: 0,
        tool_failure_count: 0,
        attachment_count: kinds.length > 0 ? Math.max(row.attachmentCount, kinds.length) : 0,
        ...(kinds.length > 0 ? { attachment_kinds: kinds } : {}),
      },
      { occurredAt: now },
    );
    if (ok) turnsLost += 1;
  }

  // 2. Reconcile orphaned media_generate jobs -> generation_finished(outcome='lost')
  const lostMediaJobs = await options.db
    .update(jobs)
    .set(asUpdate(jobs, {
      state: 'failed',
      errorCode: 'RECONCILED_LOST',
      errorMessage: 'Media generation job timed out without terminal settlement',
      terminalAt: now,
      updatedAt: now,
    }))
    .where(
      and(
        eq(jobs.kind, 'media_generate'),
        inArray(jobs.state, ['queued', 'running']),
        lt(jobs.updatedAt, generationCutoff),
      ),
    )
    .returning();

  for (const job of lostMediaJobs) {
    const payload = (job.inputPayload ?? {}) as Record<string, unknown>;
    const [ws] = await options.db
      .select({
        externalWorkspaceId: workspaces.externalWorkspaceId,
        workspaceType: workspaces.workspaceType,
      })
      .from(workspaces)
      .where(eq(workspaces.id, job.workspaceId))
      .limit(1);

    const caller = normalizeCaller(readString(payload, 'caller'));
    const rawClientApp = readString(payload, 'clientApp');
    const clientApp = caller === 'external_client' ? normalizeClientApp(rawClientApp).clientApp : undefined;
    const accountId =
      readString(payload, 'accountId') ??
      readString(payload, 'appUserId') ??
      readString(payload, 'userId') ??
      readString(payload, 'externalUserId');
    if (!accountId) continue;

    const ok = options.cloudTracking.trackGenerationFinished(
      {
        accountId,
        workspaceId: readString(payload, 'externalWorkspaceId') ?? ws?.externalWorkspaceId ?? null,
        workspaceType: normalizeWorkspaceType(readString(payload, 'workspaceType') ?? ws?.workspaceType),
        studio: normalizeStudio(readString(payload, 'studio') ?? 'motion'),
        workType: normalizeWorkType(readString(payload, 'workType') ?? (job.projectId ? 'motion' : 'none')),
        surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
        traceId: job.requestId ?? job.id,
      },
      {
        generation_id: job.id,
        attempt_no: readPositiveInt(payload, 'attemptNo', 1),
        modality: normalizeModality(readString(payload, 'modality')),
        model_id: readString(payload, 'modelId') ?? readString(payload, 'model') ?? 'unknown',
        model_provider: readString(payload, 'modelProvider') ?? 'opendesign_gateway',
        ...(readString(payload, 'capabilityId') ? { capability_id: readString(payload, 'capabilityId') } : {}),
        billing_route: normalizeBillingRoute(readString(payload, 'billingRoute')),
        caller,
        ...(clientApp ? { client_app: clientApp } : {}),
        outcome: 'lost',
        duration_ms: Math.max(0, Math.round(now.getTime() - job.createdAt.getTime())),
        ...(job.projectId ? { work_id: job.projectId } : {}),
        ...(readString(payload, 'chatId') ? { chat_id: readString(payload, 'chatId') } : {}),
        ...(readString(payload, 'turnId') ? { turn_id: readString(payload, 'turnId') } : {}),
      },
      { occurredAt: now },
    );
    if (ok) generationsLost += 1;
  }

  // 3. Reconcile orphaned export_render jobs -> export_finished(outcome='lost')
  const lostExportJobs = await options.db
    .update(jobs)
    .set(asUpdate(jobs, {
      state: 'failed',
      errorCode: 'RECONCILED_LOST',
      errorMessage: 'Export job timed out without terminal settlement',
      terminalAt: now,
      updatedAt: now,
    }))
    .where(
      and(
        eq(jobs.kind, 'export_render'),
        inArray(jobs.state, ['queued', 'running']),
        lt(jobs.updatedAt, exportCutoff),
      ),
    )
    .returning();

  for (const job of lostExportJobs) {
    const payload = (job.inputPayload ?? {}) as Record<string, unknown>;
    const [ws] = await options.db
      .select({
        externalWorkspaceId: workspaces.externalWorkspaceId,
        workspaceType: workspaces.workspaceType,
      })
      .from(workspaces)
      .where(eq(workspaces.id, job.workspaceId))
      .limit(1);

    const caller = normalizeCaller(readString(payload, 'caller'));
    const rawClientApp = readString(payload, 'clientApp');
    const clientApp = caller === 'external_client' ? normalizeClientApp(rawClientApp).clientApp : undefined;
    const accountId =
      readString(payload, 'accountId') ??
      readString(payload, 'appUserId') ??
      readString(payload, 'userId') ??
      readString(payload, 'externalUserId');
    const workId = job.projectId ?? readString(payload, 'workId');
    if (!accountId || !workId) continue;

    const workType = normalizeWorkType(readString(payload, 'workType') ?? 'motion');
    const ok = options.cloudTracking.trackExportFinished(
      {
        accountId,
        workspaceId: readString(payload, 'externalWorkspaceId') ?? ws?.externalWorkspaceId ?? null,
        workspaceType: normalizeWorkspaceType(readString(payload, 'workspaceType') ?? ws?.workspaceType),
        studio: normalizeStudio(readString(payload, 'studio') ?? 'motion'),
        workType,
        surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
        traceId: job.requestId ?? job.id,
      },
      {
        export_id: job.id,
        attempt_no: readPositiveInt(payload, 'attemptNo', 1),
        work_id: workId,
        format: normalizeExportFormat(readString(payload, 'format')),
        ...(workType === 'motion'
          ? { has_manual_edit: Boolean(payload.hasManualEdit) }
          : {}),
        ...(readString(payload, 'chatId') ? { chat_id: readString(payload, 'chatId') } : {}),
        caller,
        ...(clientApp ? { client_app: clientApp } : {}),
        outcome: 'lost',
        duration_ms: Math.max(0, Math.round(now.getTime() - job.createdAt.getTime())),
      },
      { occurredAt: now },
    );
    if (ok) exportsLost += 1;
  }

  // 4. Prune terminal `tracking_turn_runs` rows older than retention TTL (default 30d) so the table stays bounded.
  const retentionMs = options.turnRunsRetentionMs ?? DEFAULT_TURN_RUNS_RETENTION_MS;
  let turnsPruned = 0;
  if (retentionMs > 0 && typeof options.db.delete === 'function') {
    const retentionCutoff = new Date(now.getTime() - retentionMs);
    const prunedRows = await options.db
      .delete(trackingTurnRuns)
      .where(
        and(
          inArray(trackingTurnRuns.status, ['settled', 'lost']),
          lt(trackingTurnRuns.settledAt, retentionCutoff),
        ),
      )
      .returning({ turnId: trackingTurnRuns.turnId });
    turnsPruned = prunedRows.length;
  }

  return { turnsLost, generationsLost, exportsLost, turnsPruned };
}
