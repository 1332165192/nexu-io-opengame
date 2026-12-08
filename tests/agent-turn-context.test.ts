import assert from 'node:assert/strict';
import test from 'node:test';
import { isMountableProjectId, projectMountPath } from '../shared/agent-projects.ts';
import { renderTurnContext, TURN_CONTEXT_MAX_BYTES, type TurnContextProject } from '../shared/agent-turn-context.ts';

const bytes = (text: string) => Buffer.byteLength(text, 'utf8');

const game = (id: string, extra: Partial<TurnContextProject> = {}): TurnContextProject => ({
  studio: 'game', category: 'game', id, title: `Game ${id}`,
  mount: { path: projectMountPath(id, 'ro'), writable: false, ownership: 'owned' }, ...extra,
});

test('mount paths name the project by its own ID and separate writable projects from references', () => {
  assert.equal(projectMountPath('game_8f2a', 'rw'), '/workspace/projects/game_8f2a/');
  assert.equal(projectMountPath('3c1b-uuid', 'ro'), '/workspace/refs/3c1b-uuid/');
  assert.equal(isMountableProjectId('../etc'), false);
  assert.equal(isMountableProjectId('x'.repeat(129)), false);
  assert.throws(() => projectMountPath('a/b', 'rw'));
});

test('a turn without projects renders only the entry mode', () => {
  assert.equal(renderTurnContext({ entryMode: 'super-agent' }),
    '<opendesign_turn_context><entry_mode>super-agent</entry_mode></opendesign_turn_context>');
});

test('the active project and references render in the agreed shape', () => {
  const block = renderTurnContext({
    entryMode: 'super-agent',
    active: { studio: 'design', category: 'slides', id: 'design_3c1b', title: 'Neon Drift deck',
      mount: { path: '/workspace/projects/design_3c1b/', writable: true }, status: 'draft' },
    references: [game('game_8f2a', { controls: 'Arrows to drift', screenshots: ['assets/cover.png', 'assets/playtest-shot-1.png'],
      description: 'Neon racing.', selfTest: 'verified' })],
  });
  assert.equal(block, [
    '<opendesign_turn_context>',
    '  <entry_mode>super-agent</entry_mode>',
    '  <active_project studio="design" category="slides" id="design_3c1b">',
    '    <title>Neon Drift deck</title>',
    '    <mount writable="true">/workspace/projects/design_3c1b/</mount>',
    '    <status>draft</status>',
    '  </active_project>',
    '  <referenced_projects>',
    '    <project studio="game" category="game" id="game_8f2a">',
    '      <title>Game game_8f2a</title>',
    '      <mount writable="false" access="owned">/workspace/refs/game_8f2a/</mount>',
    '      <self_test>verified</self_test>',
    '      <controls>Arrows to drift</controls>',
    '      <screenshots>/workspace/refs/game_8f2a/assets/cover.png, /workspace/refs/game_8f2a/assets/playtest-shot-1.png</screenshots>',
    '      <description>Neon racing.</description>',
    '    </project>',
    '  </referenced_projects>',
    '</opendesign_turn_context>',
  ].join('\n'));
});

test('text is escaped and unmounted projects list no mount or screenshots', () => {
  const block = renderTurnContext({ entryMode: 'motion',
    active: { studio: 'motion', category: 'motion', id: 'm1', title: 'A & B <"x">', screenshots: ['assets/a.png'] } });
  assert.match(block, /<title>A &amp; B &lt;&quot;x&quot;&gt;<\/title>/);
  assert.doesNotMatch(block, /<mount|<screenshots/);
});

test('references keep the first five by relevance, listed by ID', () => {
  const block = renderTurnContext({ entryMode: 'game', references: ['f', 'a', 'e', 'b', 'd', 'c'].map(id => game(id)) });
  assert.deepEqual([...block.matchAll(/ id="(\w)"/g)].map(match => match[1]), ['a', 'b', 'd', 'e', 'f']);
});

test('over budget, descriptions are cut first and controls next; everything else stays', () => {
  const references = ['a', 'b', 'c', 'd', 'e'].map(id => game(id, {
    title: '标'.repeat(60), controls: 'c'.repeat(400), description: '长'.repeat(2000), screenshots: ['assets/1.png', 'assets/2.png', 'assets/3.png', 'assets/4.png'],
  }));
  const block = renderTurnContext({ entryMode: 'super-agent', references });
  assert.ok(bytes(block) <= TURN_CONTEXT_MAX_BYTES, `${bytes(block)} bytes`);
  assert.equal(block.match(/<mount /g)?.length, 5);
  assert.equal(block.match(/assets\/\d\.png/g)?.length, 15);
  assert.match(block, /<title>(标){40}<\/title>/);
  assert.ok((block.match(/<controls>(c+)<\/controls>/)?.[1].length ?? 160) <= 160);
  assert.ok(!block.includes('<description>' + '长'.repeat(2000)));
});

test('descriptions are dropped before any controls are removed', () => {
  const references = ['a', 'b', 'c', 'd', 'e'].map(id => game(id, { controls: 'c'.repeat(150), description: 'd'.repeat(1500) }));
  const block = renderTurnContext({ entryMode: 'super-agent', references });
  assert.ok(bytes(block) <= TURN_CONTEXT_MAX_BYTES);
  assert.equal(block.match(/<controls>/g)?.length, 5);
});
