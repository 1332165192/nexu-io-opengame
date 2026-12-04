// Draws a game hero with the account's image models, through the same asset-library generation the
// Assets page uses (no film project needed). The picture comes back as a small transparent PNG data URL
// that fits a postMessage to the game and browser storage.
import { assetMediaUrl } from '../../../../shared/asset-library';
import type { GenerationJob, Model, ProviderState } from '../../../../shared/gateway';
import type { HeroAiSubject, HeroAiView } from '../../../../shared/game-contract';
import { assetRequest } from '../assetClient';
import { loadGateway } from '../gatewayClient';
import { generationAccountPrompt } from '../imageMenuModels';

/** Models tried first: the first draws on a transparent background, the others are fast fallbacks. */
const PREFERRED = ['account:gpt-image-2.6-flare', 'account:seedream-5.0-flash', 'account:nano-banana-2-lite'];
const POLL_MS = 1500;
/** Past this the drawing is reported as timed out; the job itself may still finish in the asset library. */
export const HERO_DRAW_TIMEOUT_MS = 180_000;

export type HeroDrawAccount = 'sign-in' | 'upgrade' | undefined;
export type HeroDrawModel = Pick<Model, 'id' | 'provider' | 'modelId' | 'mode' | 'generationOptions'>;
export type HeroDrawResult = { hero: string; model: string; jobId: string; durationMs: number };
export class HeroDrawError extends Error {
  constructor(readonly reason: 'no_model' | 'failed' | 'timeout' | 'cancelled' | 'unreadable', message?: string) {
    super(message ?? reason);
  }
}

const providerReady = (providers: ProviderState[], id: string) => providers.some(provider => provider.id === id && provider.available);

/** What stands between the player and a drawing, and the image model to use when nothing does. */
export async function heroDrawSetup(): Promise<{ account: HeroDrawAccount; model?: HeroDrawModel }> {
  const gateway = await loadGateway();
  const providers = gateway.status.providers;
  const account = generationAccountPrompt(providers);
  const images = gateway.models.filter(model => model.modality === 'image' && model.mode === 'text-to-image' && providerReady(providers, model.provider));
  const routed = gateway.status.routes.image;
  const model = PREFERRED.map(id => images.find(item => item.id === id)).find(Boolean)
    ?? images.find(item => item.id === routed)
    ?? images.find(item => item.provider === 'account')
    ?? images[0];
  return { account, model };
}

/** The sentence sent to the model: the player's words plus what makes it fit the game. */
const viewLines: Record<HeroAiView, { game: string; pose: string }> = {
  side: { game: '2D side-view', pose: 'Side view facing right' },
  'top-down': { game: '2D top-down', pose: 'Top-down view from directly above, facing up' },
  rear: { game: '2D behind-the-player', pose: 'Seen from behind, facing away into the screen' },
  front: { game: '2D front-facing', pose: 'Front view facing the viewer' },
};
const subjectNouns: Record<HeroAiSubject, string> = { character: 'game character', vehicle: 'game vehicle', object: 'game object' };

/**
 * The drawing request for a hero. The game's `heroAi` card says how it shows its hero (`view`) and what the hero
 * is (`subject`); without them it is a side-view character, as in the gold miner.
 */
export function heroPrompt(description: string, lookName: string, options: { view?: HeroAiView; subject?: HeroAiSubject } = {}) {
  const view = viewLines[options.view ?? 'side'] ?? viewLines.side;
  const subject = options.subject && subjectNouns[options.subject] ? options.subject : 'character';
  const noun = subjectNouns[subject];
  return [
    `A single ${noun} for a ${view.game} arcade game: ${description.trim()}.`,
    `${view.pose}, ${subject === 'object' ? 'the whole object' : 'full body'}, centered, flat cartoon style with bold dark outlines and bright colors,`,
    `matching a "${lookName}" theme. One ${subject === 'object' ? 'object' : subject === 'vehicle' ? 'vehicle' : 'character'} only, no text, no ground, no shadow, on a transparent background.`,
  ].join(' ');
}

function heroParameters(model: HeroDrawModel): Record<string, unknown> {
  const fields = model.generationOptions?.fields ?? [];
  const params: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.key === 'background' && field.choices?.some(choice => choice.value === 'transparent')) params.background = 'transparent';
    else if (field.key === 'quality' && field.choices?.some(choice => choice.value === 'low')) params.quality = 'low';
    else if (field.key === 'aspect_ratio' && field.choices?.some(choice => choice.value === '1:1')) params.aspect_ratio = '1:1';
  }
  return params;
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = window.setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { window.clearTimeout(timer); reject(new HeroDrawError('cancelled')); }, { once: true });
});

/**
 * Turns the generated picture into a small PNG. When the model could not draw on a transparent
 * background, the plain background touching the edges is cleared so only the character remains.
 */
export async function heroPictureFrom(blob: Blob, maxSide = 256): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  clearEdgeBackground(image);
  context.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

/** Flood-fills from the edges through pixels close to the corner colour and makes them transparent. */
export function clearEdgeBackground(image: ImageData, tolerance = 40) {
  const { width, height, data } = image;
  const at = (x: number, y: number) => (y * width + x) * 4;
  // Already transparent at the corners: the model honoured the transparent background.
  if (data[3] < 16 && data[at(width - 1, height - 1) + 3] < 16) return;
  const [r0, g0, b0] = [data[0], data[1], data[2]];
  const near = (index: number) => Math.abs(data[index] - r0) + Math.abs(data[index + 1] - g0) + Math.abs(data[index + 2] - b0) <= tolerance * 3;
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  for (let x = 0; x < width; x++) stack.push(x, 0, x, height - 1);
  for (let y = 0; y < height; y++) stack.push(0, y, width - 1, y);
  while (stack.length) {
    const y = stack.pop()!, x = stack.pop()!;
    if (x < 0 || y < 0 || x >= width || y >= height || seen[y * width + x]) continue;
    seen[y * width + x] = 1;
    const index = at(x, y);
    if (!near(index)) continue;
    data[index + 3] = 0;
    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
  }
}

/** Submits one drawing and waits for it. Rejects with a HeroDrawError on failure, timeout or cancellation. */
export async function drawHero(model: HeroDrawModel, prompt: string, options: { signal?: AbortSignal; title?: string } = {}): Promise<HeroDrawResult> {
  const startedAt = Date.now();
  const submitted = await assetRequest<{ job: GenerationJob }>({
    action: 'generate', requestId: crypto.randomUUID(), modality: 'image', prompt, model: model.id, mode: model.mode,
    parameters: heroParameters(model), ...(options.title ? { name: options.title } : {}),
  });
  let job = submitted.job;
  while (job.state === 'queued' || job.state === 'running') {
    if (Date.now() - startedAt > HERO_DRAW_TIMEOUT_MS) throw new HeroDrawError('timeout');
    try {
      await sleep(POLL_MS, options.signal);
    } catch (error) {
      void assetRequest({ action: 'cancel', jobId: job.id }).catch(() => undefined);
      throw error;
    }
    job = (await assetRequest<{ job: GenerationJob }>({ action: 'status', jobId: job.id })).job;
  }
  if (job.state === 'cancelled') throw new HeroDrawError('cancelled');
  if (job.state !== 'completed') throw new HeroDrawError('failed', job.error);
  const saved = job.libraryAssets?.[0];
  if (!saved) throw new HeroDrawError('unreadable');
  const response = await fetch(assetMediaUrl(saved.assetId, saved.versionId));
  if (!response.ok) throw new HeroDrawError('unreadable');
  const hero = await heroPictureFrom(await response.blob());
  return { hero, model: model.id, jobId: job.id, durationMs: Date.now() - startedAt };
}
