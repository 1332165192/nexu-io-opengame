import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pricingEntryFields, pricingExperimentArm, pricingExperimentEnabled, trackPricingEntry } from '../shared/pricing-experiment-tracking.ts';
import { pricingExperimentHooks } from '../shared/pricing-experiment.ts';
import { createTracker, validProperties, type PendingEvent } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { unknownDevice, type DeviceIdentity } from '../tracking/device.ts';

const device = (index: number): DeviceIdentity => ({
  device_id: 'omd_' + createHash('sha256').update(String(index)).digest('hex'),
  device_id_source: 'platform',
});
const input = {
  product: 'opengame', env: {}, state: 'signed-out' as const, hookId: 'header_pricing',
  entryId: '00000000-0000-4000-8000-000000000001', occurredAt: '2026-12-08T12:00:00.000Z', device: device(1),
};

test('default is a non-enrolled control baseline, using only the existing entry identifier', () => {
  const fields = pricingEntryFields(input)!;
  assert.equal(pricingExperimentEnabled({}), false);
  assert.equal(pricingExperimentEnabled({ OPENGAME_PRICING_AA_ENABLED: 'off' }), false);
  assert.equal(fields.experiment_phase, 'baseline');
  assert.equal(fields.experiment_arm, 'control');
  assert.equal(fields.entry_id, input.entryId);
  assert.equal(validProperties(omEvents, 'pricing_entry_attribution', fields), true);
  assert.equal(JSON.stringify(fields).includes(input.device.device_id), false);
});

test('A/A assigns the same device across entries and hooks, with no synthetic identity fallback', () => {
  const env = { OPENGAME_PRICING_AA_ENABLED: '1' };
  const first = pricingEntryFields({ ...input, env })!;
  for (const hookId of pricingExperimentHooks) {
    const next = pricingEntryFields({ ...input, env, hookId, entryId: '00000000-0000-4000-8000-000000000002' })!;
    assert.equal(next.experiment_phase, 'aa');
    assert.equal(next.experiment_arm, first.experiment_arm);
    assert.equal(validProperties(omEvents, 'pricing_entry_attribution', next), true);
  }
  assert.equal(pricingEntryFields({ ...input, env, device: unknownDevice })!.experiment_arm, 'unassigned');
  assert.equal(pricingExperimentArm({ device_id: 'unknown', device_id_source: 'platform' }), 'unassigned');
  const arms = Array.from({ length: 1000 }, (_, i) => pricingExperimentArm(device(i)));
  const controls = arms.filter(arm => arm === 'control').length;
  assert.ok(controls > 450 && controls < 550);
  assert.equal(arms.filter(arm => arm === 'unassigned').length, 0);
});

test('excludes noneligible products, runtime, account states, and invalid entry data', () => {
  for (const patch of [
    { product: 'openmotion' }, { env: { OPENMOTION_DEPLOYMENT_MODE: 'cloud' } },
    { state: 'authorizing' as const }, { state: 'signed-in' as const },
    { state: 'unavailable' as const }, { state: 'reauth-required' as const },
    { hookId: 'studio_free_gate' }, { hookId: 'bf_modal_image' }, { entryId: 'not-a-uuid' },
  ]) assert.equal(pricingEntryFields({ ...input, ...patch }), undefined);
});

test('respects telemetry opt-out and browser DNT before recording a guest entry', async t => {
  for (const [key, value] of Object.entries({
    OPENMOTION_PRODUCT: 'opengame', OPENMOTION_DEPLOYMENT_MODE: 'local', OPENGAME_PRICING_AA_ENABLED: '0',
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const events: PendingEvent[] = [];
  const tracking = createTracker({ registry: omEvents, entrypoint: 'mcp', enabled: true,
    flushIntervalMs: 0, send: async batch => { events.push(...batch); return 'accepted'; } });
  t.after(() => tracking.close());
  const params = new URLSearchParams({ pricing_entry_id: input.entryId, pricing_hook_id: input.hookId });
  await trackPricingEntry(tracking, 'signed-out', params, true);
  tracking.setEnabled(false);
  await trackPricingEntry(tracking, 'signed-out', params, false);
  tracking.setEnabled(true);
  await trackPricingEntry(tracking, 'authorizing', params, false);
  assert.equal(tracking.pending(), 0);
  await trackPricingEntry(tracking, 'signed-out', params, false);
  await tracking.flush();
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'pricing_entry_attribution');
  assert.equal(events[0].entrypoint, 'mcp');
  assert.equal(events[0].properties.entry_id, input.entryId);
  assert.equal(events[0].properties.experiment_phase, 'baseline');
  assert.equal(events[0].properties.experiment_arm, 'control');
  assert.equal('device_id' in events[0].properties, false);
});
