import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mediaDigest } from '../shared/repository-media.ts';
import { syncPrismGameTemplates } from '../shared/prism-game-templates.ts';
import { zip } from '../scripts/zip.mjs';

test('a Prism refresh pins internal source bytes and atomically replaces visible cards by publication', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-games-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bytes = zip([
    { name: 'game.json', data: Buffer.from('{"id":"demo","title":"Original"}') },
    { name: 'index.html', data: Buffer.from('<canvas></canvas>') },
  ]);
  const digest = mediaDigest(bytes);
  const card = { id: 'demo', name: 'Published title', controls: 'Click', summary: 'Demo game',
    isVisible: true, source: 'https://r-internal.powerformer.net/files/' + digest };
  const page = { pageId: 'templates.game', games: [card] };
  const pub = { resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000001', content: { en: page } };
  let corrupt = true;
  let downloads = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === 'https://r.powerformer.net/resources/' + pub.resourceId + '/channels/default/main.json') return Response.json(pub);
    assert.equal(url, 'https://r-internal.powerformer.net/files/' + digest);
    downloads++;
    return new Response(new Uint8Array(corrupt ? Buffer.from('corrupt') : bytes));
  });
  await assert.rejects(syncPrismGameTemplates('dev', root), /integrity/);
  assert.deepEqual(await readdir(path.join(root, 'dev')), []);
  corrupt = false;
  const first = await syncPrismGameTemplates('dev', root);
  assert.equal(JSON.parse(await readFile(path.join(first.templates, 'demo/game.json'), 'utf8')).title, 'Published title');
  card.isVisible = false;
  pub.publicationId = '00000000-0000-4000-8000-000000000002';
  const second = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(await readdir(second.templates), []);
  assert.equal(await readFile(path.join(first.templates, 'demo/index.html'), 'utf8'), '<canvas></canvas>');
  assert.equal(downloads, 2);
});
