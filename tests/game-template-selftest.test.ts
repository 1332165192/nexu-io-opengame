import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GameProjects, normalizeSelfTestAssertions } from '../game-projects.ts';

const templates = fileURLToPath(new URL('../templates/games/', import.meta.url));
const checkpoints = {
  'castle-crush': [[25, 'siege'], [150, 'settling'], [150, 'advance'], [150, 'advance']],
  'drift-dash': [[259, 'lap-0'], [260, 'lap-1'], [520, 'lap-2'], [780, 'lap-3']],
  'gate-legion': [[24, 'gates'], [60, 'gates'], [60, 'battle'], [20, 'battle']],
  'lane-turret': [[40, 'defending'], [60, 'cleared'], [900, 'cleared'], [1050, 'cleared']],
  'merge-bakery': [[15, 'baking'], [50, 'oven-ready'], [250, 'baking']],
  'pin-rescue': [[7, 'pulling'], [10, 'delivered'], [49, 'pulling'], [50, 'delivered']],
  'sky-runner': [[112, 'intro'], [120, 'warmup'], [530, 'traffic'], [4980, 'traffic']],
  'slime-swell': [[180, 'resting'], [311, 'feeding'], [1099, 'resting'], [1200, 'resting']],
  'sort-stack': [[20, 'sorting'], [110, 'transition'], [110, 'advance'], [110, 'transition']],
  'tilt-temple': [[0, 'maze'], [100, 'maze'], [100, 'portal'], [100, 'portal']],
} as const;

test('Strict self-test reports reject absent, malformed and false results with repair details', () => {
  assert.deepEqual(normalizeSelfTestAssertions(null), []);
  for (const raw of [null, false, {}, { checks: [] }, { checks: ['boot'] }, { score: { ok: 'true' } }, {
    passed: false, checks: [{ name: 'score', pass: true }],
  }, Object.fromEntries(Array.from({ length: 51 }, (_, i) => [i, i !== 50]))]) {
    const checks = normalizeSelfTestAssertions(raw, true);
    assert.ok(checks.some(check => !check.passed && check.reason), JSON.stringify(raw));
  }
  const [failure] = normalizeSelfTestAssertions({ score: { pass: false, detail: 'Award ten points per coin.' } }, true);
  assert.equal(failure.name, 'selfTest:score');
  assert.equal(failure.reason, 'Award ten points per coin.');
});

test('Source templates ship working browser self-tests and deterministic rule checkpoints', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-template-rules-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const service = new GameProjects(workspace, templates);

  for (const [id, expected] of Object.entries(checkpoints)) {
    await t.test(id, async () => {
      const [entry, logic, validation] = await Promise.all([
        readFile(path.join(templates, id, 'index.html'), 'utf8'),
        import(new URL(`../templates/games/${id}/logic.js`, import.meta.url).href),
        service.validate(id),
      ]);
      assert.match(entry, /<script type="module">\s*import\s*\{[^}]*runSelfTests[^}]*\}\s*from "\.\/logic\.js"/);
      assert.match(entry, /window\.__omGame\s*=\s*\{.*?\brunSelfTests\b/s);
      assert.ok(validation.passed, JSON.stringify(validation.diagnostics));
      assert.equal(validation.hasLogicModule, true);
      const assertions = normalizeSelfTestAssertions(logic.runSelfTests(), true);
      assert.equal(assertions.length, 3);
      assert.ok(assertions.every(check => check.passed), JSON.stringify(assertions));

      const simulation = await service.simulate(id, { maxTicks: 8 });
      assert.deepEqual(simulation.result, { over: true, winners: ['player-1'], tick: expected.length });
      assert.deepEqual(simulation.timeline.slice(1).map(({ state }) => [state.score, state.phase]), expected);
    });
  }
});
