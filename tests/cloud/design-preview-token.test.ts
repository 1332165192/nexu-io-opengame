import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESIGN_PREVIEW_PATH_RE, designPreviewBase, signDesignPreviewToken, verifyDesignPreviewToken,
} from '../../src/auth/design-preview-token.ts';

const projectId = '11111111-2222-4333-8444-555555555555';
const owner = { workspaceId: 'w1', userId: 'u1' };

test('a design preview token names one person and one project, and expires', () => {
  const { token, exp } = signDesignPreviewToken({ projectId, ...owner, nowMs: 1_000_000 }, 'secret');
  assert.match(token, /^om_dpt_/);
  assert.deepEqual(verifyDesignPreviewToken(token, 'secret', projectId, 1_000_000),
    { typ: 'om_design_preview', pid: projectId, wid: 'w1', uid: 'u1', iat: 1000, exp });
  assert.equal(verifyDesignPreviewToken(token, 'other-secret', projectId, 1_000_000), null);
  assert.equal(verifyDesignPreviewToken(token, 'secret', '11111111-2222-4333-8444-666666666666', 1_000_000), null);
  assert.equal(verifyDesignPreviewToken(token, 'secret', projectId, exp * 1000), null);
  assert.equal(verifyDesignPreviewToken(`${token}x`, 'secret', projectId, 1_000_000), null);
  assert.throws(() => signDesignPreviewToken({ projectId: '../x', ...owner }, 'secret'));
});

test('the preview base carries the token in the path, so relative files load under it', () => {
  const base = designPreviewBase('https://preview.example', projectId, 'om_dpt_a.b');
  const match = DESIGN_PREVIEW_PATH_RE.exec(new URL(`${base}assets/app.css`).pathname)!;
  assert.deepEqual([match[1], decodeURIComponent(match[2]), match[3]], [projectId, 'om_dpt_a.b', 'assets/app.css']);
});

test('Studio previews a cloud project on its preview base and a desktop project on the raw route', async () => {
  const { designPreviewHref, designRoutes } = await import('../../shared/design-project.ts');
  assert.equal(designPreviewHref({ id: projectId }, 'index.html'), designRoutes.raw(projectId, 'index.html'));
  assert.equal(designPreviewHref({ id: projectId, previewBase: 'https://preview.example/p/~t/x/' }, 'index.html'),
    'https://preview.example/p/~t/x/index.html');
});
