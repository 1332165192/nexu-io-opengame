import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { classifyRenderErrno, classifyRenderFailure } from '../shared/render-failure.ts';
import { omEvents } from '../tracking/events.ts';
import { WorkspaceStore, trackExportResult, type ExportJob } from '../workspace.ts';

test('classifyRenderFailure classifies common stderr patterns beyond @hf-diagnostic', () => {
  assert.equal(classifyRenderFailure('Error: ENOSPC: no space left on device, write'), 'disk_full');
  assert.equal(classifyRenderFailure('Error: EMFILE: too many open files'), 'file_limit');
  assert.equal(classifyRenderFailure('Error: Target page, context or browser has been closed'), 'transient_browser_error');
  assert.equal(classifyRenderFailure('TimeoutError: Navigation timeout of 30000 ms exceeded'), 'browser_protocol_timeout');
  assert.equal(classifyRenderFailure('Uncaught ReferenceError: foo is not defined'), 'page_error');
  assert.equal(classifyRenderFailure('Composition not found in index.html'), 'composition_error');
  assert.equal(classifyRenderFailure('Failed to load resource: the server responded with a status of 404 Not Found'), 'asset_missing');
  assert.equal(classifyRenderFailure('ffmpeg exited with code 1: Conversion failed!'), 'encoder');
  assert.equal(classifyRenderFailure('Error: EACCES: permission denied, open out.mp4'), 'permission_denied');
  assert.equal(classifyRenderFailure('browserType.launch: Executable doesn\'t exist at /chrome'), 'browser_start');
  assert.equal(classifyRenderFailure('completely novel opaque crash'), 'unclassified');

  assert.equal(classifyRenderErrno('COMMAND_TIMEOUT'), 'command_timeout');
  assert.equal(classifyRenderErrno('ENOSPC'), 'disk_full');
  assert.equal(classifyRenderErrno('ENOENT'), 'asset_missing');
  assert.equal(classifyRenderErrno('EACCES'), 'permission_denied');
  assert.equal(classifyRenderErrno(undefined), undefined);
});

test('reconcileInterruptedExport records queued_never_claimed, queued_blocked_by_active_export, and queue_duration_ms', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'og-export-attr-'));
  try {
    const store = new WorkspaceStore(dir, 'proj-attr');
    const tracked: Array<{ event: string; fields: Record<string, unknown> }> = [];
    const tracking = {
      track(event: string, fields: Record<string, unknown>) {
        tracked.push({ event, fields });
      },
    } as never;

    const now = Date.now();
    const expiredQueued: ExportJob = {
      id: '11111111-1111-4111-8111-111111111111',
      projectId: 'proj-attr',
      revision: 'rev-1',
      state: 'pending',
      stage: 'queued',
      createdAt: now - 60_000,
      expiresAt: now - 1_000,
    };
    await store.saveJob(expiredQueued);

    const res1 = await store.reconcileInterruptedExport(expiredQueued, tracking);
    assert.equal(res1.reconciled, true);
    assert.equal(res1.job?.failureCode, 'EXPORT_DEADLINE_EXCEEDED');
    assert.equal(res1.job?.interruptionReason, 'queued_never_claimed');
    const ev1 = tracked.find(item => item.event === 'export_result');
    assert.equal(ev1?.fields.interruption_reason, 'queued_never_claimed');
    assert.ok(typeof ev1?.fields.queue_duration_ms === 'number' && ev1.fields.queue_duration_ms >= 59_000);

    // Second job expires while another active export is running
    tracked.length = 0;
    const activeRunning: ExportJob = {
      id: '22222222-2222-4222-8222-222222222222',
      projectId: 'proj-attr',
      revision: 'rev-2',
      state: 'running',
      stage: 'rendering',
      workerPid: process.pid,
      createdAt: now - 30_000,
      claimedAt: now - 29_000,
      expiresAt: now + 600_000,
    };
    const blockedQueued: ExportJob = {
      id: '33333333-3333-4333-8333-333333333333',
      projectId: 'proj-attr',
      revision: 'rev-3',
      state: 'pending',
      stage: 'queued',
      createdAt: now - 50_000,
      expiresAt: now - 1_000,
    };
    await store.saveJob(activeRunning);
    await store.saveJob(blockedQueued);

    const res2 = await store.reconcileInterruptedExport(blockedQueued, tracking);
    assert.equal(res2.reconciled, true);
    assert.equal(res2.job?.interruptionReason, 'queued_blocked_by_active_export');
    const ev2 = tracked.find(item => item.event === 'export_result');
    assert.equal(ev2?.fields.interruption_reason, 'queued_blocked_by_active_export');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('trackExportResult emits verification_exit_code and schema accepts new export_result fields', () => {
  const tracked: Array<{ event: string; fields: Record<string, unknown> }> = [];
  const tracking = {
    track(event: string, fields: Record<string, unknown>) {
      tracked.push({ event, fields });
    },
  } as never;
  const now = Date.now();
  trackExportResult(tracking, {
    id: '44444444-4444-4444-8444-444444444444',
    revision: 'rev-4',
    state: 'failed',
    createdAt: now - 10_000,
    claimedAt: now - 9_500,
    terminalAt: now,
    expiresAt: now + 60_000,
    failureStage: 'verification',
    failureCode: 'EXPORT_VERIFICATION_FAILED',
    verificationReason: 'process_error',
    verificationExitCode: 1,
    terminalSignal: 'SIGKILL',
    checkCode: 'full-decode',
  });
  assert.equal(tracked.length, 1);
  assert.equal(tracked[0].fields.verification_exit_code, 1);
  assert.equal(tracked[0].fields.terminal_signal, 'SIGKILL');
  assert.ok('interruption_reason' in omEvents.export_result.fields);
  assert.ok('verification_exit_code' in omEvents.export_result.fields);
});
