/**
 * Parent-window live audition player and file reader for quick-remix sound packs and custom BGM.
 */
import { MAX_REMIX_AUDIO_BYTES, soundPackFor } from '../../../../shared/game-audio-packs';

let previewCtx: AudioContext | null = null;
let stopTimer: number | null = null;
let previewEl: HTMLAudioElement | null = null;
let activeId: string | null = null;
const listeners = new Set<(id: string | null) => void>();

function notify(id: string | null) {
  activeId = id;
  listeners.forEach(fn => fn(id));
}

export function subscribeAudioPreview(listener: (id: string | null) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getActiveAudioPreviewId(): string | null {
  return activeId;
}

export function stopAudioPreview() {
  if (stopTimer !== null) {
    window.clearTimeout(stopTimer);
    stopTimer = null;
  }
  if (previewEl) {
    try {
      previewEl.pause();
      previewEl.currentTime = 0;
    } catch { /* ignore */ }
    previewEl = null;
  }
  if (activeId !== null) notify(null);
}

function ensurePreviewContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  try {
    if (!previewCtx || previewCtx.state === 'closed') previewCtx = new Ctor();
    if (previewCtx.state === 'suspended') void previewCtx.resume().catch(() => {});
    return previewCtx;
  } catch {
    return null;
  }
}

/** Plays a short ~1.5 s signature SFX + melody preview for a built-in pack (toggles off if already playing). */
export function playAudioPackPreview(soundId: string) {
  if (activeId === soundId) {
    stopAudioPreview();
    return;
  }
  stopAudioPreview();
  const ctx = ensurePreviewContext();
  if (!ctx) return;
  const pack = soundPackFor(soundId);
  const recipe = pack.recipe;
  const now = ctx.currentTime + 0.02;

  try {
    const out = ctx.createGain();
    out.gain.value = recipe ? Math.min(1, (recipe.gainScale || 1) * 0.9) : 0.9;
    let entry: AudioNode = out;
    if (recipe && recipe.filterType !== 'allpass') {
      const filter = ctx.createBiquadFilter();
      filter.type = recipe.filterType;
      filter.frequency.value = recipe.filterFreq;
      filter.Q.value = recipe.filterQ;
      if (recipe.filterType === 'highshelf' && typeof recipe.filterGainDb === 'number') {
        filter.gain.value = recipe.filterGainDb;
      }
      filter.connect(out);
      entry = filter;
    }
    out.connect(ctx.destination);

    // Three snappy SFX-style cues followed by a brief melodic flourish from the pack.
    const sampleNotes = recipe
      ? [
          { hz: recipe.bgmNotes.find(n => n > 0) ?? 440, at: 0, dur: 0.11, vol: 0.16, wave: recipe.wave, drop: recipe.pitchDrop },
          { hz: (recipe.bgmNotes.find(n => n > 0) ?? 440) * 1.25, at: 0.14, dur: 0.11, vol: 0.16, wave: recipe.wave, drop: recipe.pitchDrop },
          { hz: (recipe.bgmNotes.find(n => n > 0) ?? 440) * 1.5, at: 0.28, dur: 0.18, vol: 0.19, wave: recipe.wave, drop: undefined },
          ...recipe.bgmNotes
            .filter(n => n > 0)
            .slice(0, 5)
            .map((hz, idx) => ({ hz, at: 0.54 + idx * 0.19, dur: Math.min(0.28, recipe.bgmDecay), vol: 0.11, wave: recipe.bgmWave, drop: undefined })),
        ]
      : [
          { hz: 523.25, at: 0, dur: 0.09, vol: 0.13, wave: 'sine' as const, drop: undefined },
          { hz: 659.25, at: 0.13, dur: 0.09, vol: 0.13, wave: 'sine' as const, drop: undefined },
          { hz: 783.99, at: 0.26, dur: 0.16, vol: 0.15, wave: 'triangle' as const, drop: undefined },
          { hz: 1046.5, at: 0.48, dur: 0.22, vol: 0.12, wave: 'sine' as const, drop: undefined },
        ];

    for (const note of sampleNotes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + note.at;
      osc.type = note.wave;
      osc.frequency.setValueAtTime(note.hz, start);
      if (note.drop) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, note.hz * note.drop), start + Math.min(0.08, note.dur));
      }
      if (recipe?.detune) osc.detune.value = recipe.detune;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(note.vol, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);
      osc.connect(gain);
      gain.connect(entry);
      osc.start(start);
      osc.stop(start + note.dur + 0.02);
    }

    const totalMs = Math.round(((sampleNotes.at(-1)?.at ?? 0.5) + (sampleNotes.at(-1)?.dur ?? 0.2) + 0.12) * 1000);
    notify(soundId);
    stopTimer = window.setTimeout(() => {
      stopTimer = null;
      if (activeId === soundId) notify(null);
    }, totalMs);
  } catch {
    notify(null);
  }
}

export const CUSTOM_BGM_PREVIEW_ID = '__custom_bgm__';

/** Auditions an uploaded or persisted custom BGM track for up to 10 seconds (toggles off if already playing). */
export function playBgmPreview(url: string) {
  if (activeId === CUSTOM_BGM_PREVIEW_ID) {
    stopAudioPreview();
    return;
  }
  stopAudioPreview();
  if (typeof Audio !== 'function' || !url) return;
  try {
    const el = new Audio(url);
    el.volume = 0.45;
    previewEl = el;
    notify(CUSTOM_BGM_PREVIEW_ID);
    el.onended = () => { if (previewEl === el) stopAudioPreview(); };
    el.onerror = () => { if (previewEl === el) stopAudioPreview(); };
    const promise = el.play();
    if (promise && typeof promise.catch === 'function') {
      promise.catch(() => { if (previewEl === el) stopAudioPreview(); });
    }
    stopTimer = window.setTimeout(() => {
      if (previewEl === el) stopAudioPreview();
    }, 10_000);
  } catch {
    stopAudioPreview();
  }
}

const AUDIO_EXT_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  webm: 'audio/webm',
};

const SUPPORTED_AUDIO_MIME_RE = /^audio\/(mpeg|mp3|wav|wave|x-wav|ogg|mp4|x-m4a|m4a|aac|webm)$/i;

export type ReadAudioError = 'too_large' | 'unsupported' | 'failed';

/** Reads a user-picked audio file as a `data:audio/...;base64,...` URL within `MAX_REMIX_AUDIO_BYTES`. */
export function readAudioFileAsDataUrl(file: File): Promise<{ dataUrl: string; name: string }> {
  return new Promise((resolve, reject) => {
    if (file.size <= 0) {
      reject(new Error('unsupported' satisfies ReadAudioError));
      return;
    }
    if (file.size > MAX_REMIX_AUDIO_BYTES) {
      reject(new Error('too_large' satisfies ReadAudioError));
      return;
    }
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const inferredMime = SUPPORTED_AUDIO_MIME_RE.test(file.type) ? file.type : AUDIO_EXT_MIME[ext];
    if (!inferredMime) {
      reject(new Error('unsupported' satisfies ReadAudioError));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('failed' satisfies ReadAudioError));
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      const comma = raw.indexOf(',');
      if (comma < 0) {
        reject(new Error('failed' satisfies ReadAudioError));
        return;
      }
      const b64 = raw.slice(comma + 1);
      resolve({ dataUrl: `data:${inferredMime};base64,${b64}`, name: file.name });
    };
    reader.readAsDataURL(file);
  });
}
