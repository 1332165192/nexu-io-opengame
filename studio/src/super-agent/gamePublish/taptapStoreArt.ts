import { gameReader, zipStore, type GamePackageResult } from './gamePackage';

async function renderCover(source: ImageBitmap, width: number, height: number, type: string) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas is unavailable. Open the Publish panel in a browser with canvas support.');
  const scale = Math.max(width / source.width, height / source.height);
  const w = source.width * scale;
  const h = source.height * scale;
  ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('Could not encode the cover. Try a different cover image.'));
  }, type, 0.9));
}

export async function buildTaptapStoreArt(gameId: string, slug: string, revision?: string, coverPath?: string): Promise<GamePackageResult> {
  const reader = gameReader(gameId, revision);
  const files = await reader.inventory();
  // Metadata may name a relative asset or use the game's same-origin play route.
  const play = new URL('/motion-api/games/' + encodeURIComponent(gameId) + '/play/', location.origin);
  const ref = (coverPath || '').replace(/^\/(?:cloud-)?api\//, '/motion-api/');
  const candidate = URL.canParse(ref, play) ? new URL(ref, play) : undefined;
  const cover = files.find(({ path }) => path === coverPath)
    ?? files.find(({ path }) => {
      const encoded = path.split('/').map(encodeURIComponent).join('/');
      return candidate?.origin === play.origin && candidate.pathname === play.pathname + encoded;
    })
    ?? files.find(file => file.path === 'assets/cover.png')
    ?? files.find(file => /^(?:assets\/)?cover\.(?:png|jpe?g|webp)$/i.test(file.path));
  if (!cover) throw new Error('No game cover in this revision. Add assets/cover.png and select the updated revision.');
  const blob = await (await reader.readFile(cover.path)).blob();
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(blob); }
  catch { throw new Error('Could not decode the game cover. Use a valid PNG, JPEG or WebP image and retry.'); }
  try {
    const icon = await renderCover(bitmap, 512, 512, 'image/png');
    const promo = await renderCover(bitmap, 1920, 1080, 'image/jpeg');
    const data = zipStore([
      { name: 'icon-512.png', data: new Uint8Array(await icon.arrayBuffer()) },
      { name: 'promo-1920x1080.jpg', data: new Uint8Array(await promo.arrayBuffer()) },
    ]);
    return { fileName: slug + '-taptap-store-art.zip', bytes: data.length, checks: [],
      blob: new Blob([data], { type: 'application/zip' }) };
  } finally {
    bitmap.close();
  }
}
