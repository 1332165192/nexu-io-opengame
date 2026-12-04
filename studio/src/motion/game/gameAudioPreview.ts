/**
 * Parent-window live audition player and file reader for quick-remix sound packs and custom BGM.
 * Uses the exact same melody (`bgmNotes`), bass (`bgmBass`), tempo (`bgmStepMs`), waveform, and
 * filter cutoff as `shared/game-remix-audio.ts` so previewing a pack matches in-game playback 1:1.
 */
import { MAX_REMIX_AUDIO_BYTES, soundPackFor } from '../../../../shared/game-audio-packs';

let previewCtx: AudioContext | null = null;
let previewGain: GainNode | null = null;
let previewOscs: OscillatorNode[] = [];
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
  if (previewGain && previewCtx) {
    try {
      const now = previewCtx.currentTime;
      previewGain.gain.cancelScheduledValues(now);
      previewGain.gain.setTargetAtTime(0.0001, now, 0.01);
    } catch { /* ignore */ }
    previewGain = null;
  }
  for (const osc of previewOscs) {
    try { osc.stop(); } catch { /* already stopped */ }
  }
  previewOscs = [];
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

/**
 * Plays the exact opening 8 steps (with rests + bass accompaniment + exact `bgmStepMs` tempo)
 * of the chosen pack's BGM, plus two matching SFX taps, so audition matches in-game playback 1:1.
 * Calling again with the active id stops playback immediately.
 */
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
    const master = ctx.createGain();
    master.gain.value = 1;
    master.connect(ctx.destination);
    previewGain = master;
    const oscs: OscillatorNode[] = [];
    previewOscs = oscs;

    if (!recipe) {
      // Brief neutral chime representing default untouched game audio.
      const neutral = [
        { hz: 523.25, at: 0, dur: 0.1, vol: 0.12 },
        { hz: 659.25, at: 0.14, dur: 0.12, vol: 0.12 },
        { hz: 783.99, at: 0.28, dur: 0.22, vol: 0.14 },
      ];
      for (const note of neutral) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const t = now + note.at;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.hz, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(note.vol, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + note.dur);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + note.dur + 0.02);
        oscs.push(osc);
      }
      notify(soundId);
      stopTimer = window.setTimeout(() => {
        stopTimer = null;
        if (activeId === soundId) stopAudioPreview();
      }, 650);
      return;
    }

    // Exact same lowpass BGM bus as shared/game-remix-audio.ts
    const bus = ctx.createBiquadFilter();
    bus.type = 'lowpass';
    bus.Q.value = 0.8;
    bus.frequency.value = recipe.bgmFilterHz || 2400;
    bus.connect(master);

    const stepSec = Math.max(0.12, (recipe.bgmStepMs || 260) / 1000);
    const stepCount = Math.min(12, recipe.bgmNotes.length);
    const vol = Math.min(0.22, (recipe.bgmVol || 0.09) * 1.35);
    const dec = recipe.bgmDecay || 0.26;

    for (let i = 0; i < stepCount; i++) {
      const t = now + i * stepSec;
      const hz = recipe.bgmNotes[i];
      if (hz && hz > 0) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = recipe.bgmWave;
        osc.frequency.setValueAtTime(hz, t);
        if (recipe.sfxStyle === 'woodfish') {
          osc.frequency.exponentialRampToValueAtTime(Math.max(40, hz * 0.76), t + Math.min(0.11, dec));
        }
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(vol, t + 0.016);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
        osc.connect(g);
        g.connect(bus);
        osc.start(t);
        osc.stop(t + dec + 0.03);
        oscs.push(osc);
      }
      if (i % 4 === 0 && recipe.bgmBass.length) {
        const bHz = recipe.bgmBass[Math.floor(i / 4) % recipe.bgmBass.length];
        if (bHz && bHz > 0) {
          const bo = ctx.createOscillator();
          const bg = ctx.createGain();
          const bLen = Math.max(0.38, stepSec * 3.4);
          bo.type = recipe.sfxStyle === 'cyber' ? 'triangle' : 'sine';
          bo.frequency.setValueAtTime(bHz, t);
          bg.gain.setValueAtTime(0.0001, t);
          bg.gain.linearRampToValueAtTime(vol * 0.58, t + 0.03);
          bg.gain.exponentialRampToValueAtTime(0.0001, t + bLen);
          bo.connect(bg);
          bg.connect(bus);
          bo.start(t);
          bo.stop(t + bLen + 0.04);
          oscs.push(bo);
        }
      }
    }

    const totalMs = Math.round((stepCount * stepSec + dec + 0.15) * 1000);
    notify(soundId);
    stopTimer = window.setTimeout(() => {
      stopTimer = null;
      if (activeId === soundId) stopAudioPreview();
    }, totalMs);
  } catch {
    stopAudioPreview();
  }
}

export const CUSTOM_BGM_PREVIEW_ID = '__custom_bgm__';

/** Auditions an uploaded or AI-generated custom BGM track for up to 12 seconds (toggles off if already playing). */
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
    }, 12_000);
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

/** Converts an audio Blob into a `data:audio/...;base64,...` URL within `MAX_REMIX_AUDIO_BYTES`. */
export function blobToAudioDataUrl(blob: Blob, fallbackMime = 'audio/mpeg'): Promise<string> {
  return new Promise((resolve, reject) => {
    if (blob.size <= 0) {
      reject(new Error('unsupported' satisfies ReadAudioError));
      return;
    }
    if (blob.size > MAX_REMIX_AUDIO_BYTES) {
      reject(new Error('too_large' satisfies ReadAudioError));
      return;
    }
    const cleanType = (blob.type || '').split(';')[0].trim();
    const mime = SUPPORTED_AUDIO_MIME_RE.test(cleanType) ? cleanType : fallbackMime;
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('failed' satisfies ReadAudioError));
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      const comma = raw.indexOf(',');
      if (comma < 0) {
        reject(new Error('failed' satisfies ReadAudioError));
        return;
      }
      resolve(`data:${mime};base64,${raw.slice(comma + 1)}`);
    };
    reader.readAsDataURL(blob);
  });
}

/** Reads a user-picked audio file as a `data:audio/...;base64,...` URL within `MAX_REMIX_AUDIO_BYTES`. */
export async function readAudioFileAsDataUrl(file: File): Promise<{ dataUrl: string; name: string }> {
  if (file.size <= 0) throw new Error('unsupported' satisfies ReadAudioError);
  if (file.size > MAX_REMIX_AUDIO_BYTES) throw new Error('too_large' satisfies ReadAudioError);
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const cleanType = (file.type || '').split(';')[0].trim();
  const inferredMime = SUPPORTED_AUDIO_MIME_RE.test(cleanType) ? cleanType : AUDIO_EXT_MIME[ext];
  if (!inferredMime) throw new Error('unsupported' satisfies ReadAudioError);
  const dataUrl = await blobToAudioDataUrl(file, inferredMime);
  return { dataUrl, name: file.name };
}
