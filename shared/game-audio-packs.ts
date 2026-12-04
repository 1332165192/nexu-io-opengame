/**
 * Built-in procedural WebAudio sound packs for quick-remix game templates.
 * Shared across Studio UI (picker + live audition), runtime iframe audio morphing,
 * and backend persistence (`GameRemixState.soundId`).
 */

export const ORIGINAL_SOUND_ID = 'original';
export const MAX_REMIX_AUDIO_BYTES = 3 * 1024 * 1024;
export const MAX_BGM_NAME_LENGTH = 64;

export type BuiltInSoundPackId = 'original' | 'guofeng' | 'retro8bit' | 'cyber' | 'musicbox' | 'woodfish';
export type AudioOscWave = 'sine' | 'triangle' | 'square' | 'sawtooth';
export type AudioFilterKind = 'allpass' | 'lowpass' | 'highshelf' | 'bandpass';

export type GameAudioPackRecipe = {
  wave: AudioOscWave;
  /** Semitone offsets inside one octave (0..11) used to quantize oscillator frequencies. */
  scale: readonly number[];
  /** Multiplier applied before scale quantization. */
  pitchRatio: number;
  /** Oscillator detune in cents. */
  detune: number;
  /** Playback rate multiplier applied to AudioBufferSourceNode SFX (e.g. Cocos games). */
  bufferRate: number;
  filterType: AudioFilterKind;
  filterFreq: number;
  filterQ: number;
  /** Highshelf gain in dB when `filterType === 'highshelf'`. */
  filterGainDb?: number;
  /** Gain trim applied to morphed SFX so square/sawtooth waves match sine loudness. */
  gainScale: number;
  /** Optional downward pitch ratio applied on short un-ramped oscillator notes (woodblock tap). */
  pitchDrop?: number;
  /** Soft looping ambient BGM phrase (Hz, 0 = rest). */
  bgmNotes: readonly number[];
  bgmWave: AudioOscWave;
  bgmStepMs: number;
  bgmVol: number;
  bgmDecay: number;
};

export type GameAudioPack = {
  id: BuiltInSoundPackId;
  /** English i18n key displayed as the card title. */
  name: string;
  /** English i18n key displayed as the concise subtitle. */
  subtitle: string;
  /** Undefined for `original`, which runs 100% transparent pass-through. */
  recipe?: GameAudioPackRecipe;
};

export const GAME_AUDIO_PACKS: readonly GameAudioPack[] = [
  {
    id: 'original',
    name: 'Original sound',
    subtitle: 'Default game audio',
  },
  {
    id: 'guofeng',
    name: 'Guofeng chimes',
    subtitle: 'Guzheng & jade',
    recipe: {
      wave: 'triangle',
      scale: [0, 2, 4, 7, 9],
      pitchRatio: 1.0,
      detune: 0,
      bufferRate: 0.96,
      filterType: 'lowpass',
      filterFreq: 2600,
      filterQ: 0.9,
      gainScale: 0.95,
      bgmNotes: [523.25, 0, 587.33, 659.25, 783.99, 0, 659.25, 587.33, 659.25, 0, 523.25, 440, 392, 0, 440, 523.25],
      bgmWave: 'triangle',
      bgmStepMs: 310,
      bgmVol: 0.036,
      bgmDecay: 0.28,
    },
  },
  {
    id: 'retro8bit',
    name: 'Retro 8-bit',
    subtitle: 'Chiptune arcade',
    recipe: {
      wave: 'square',
      scale: [0, 2, 4, 5, 7, 9, 11],
      pitchRatio: 1.05,
      detune: 0,
      bufferRate: 1.12,
      filterType: 'lowpass',
      filterFreq: 3400,
      filterQ: 0.7,
      gainScale: 0.55,
      bgmNotes: [329.63, 392, 523.25, 659.25, 523.25, 392, 349.23, 440, 523.25, 698.46, 523.25, 440, 392, 493.88, 587.33, 783.99],
      bgmWave: 'square',
      bgmStepMs: 185,
      bgmVol: 0.017,
      bgmDecay: 0.13,
    },
  },
  {
    id: 'cyber',
    name: 'Cyber synth',
    subtitle: 'Synthwave pulse',
    recipe: {
      wave: 'sawtooth',
      scale: [0, 2, 3, 5, 7, 8, 10],
      pitchRatio: 0.92,
      detune: 7,
      bufferRate: 0.92,
      filterType: 'lowpass',
      filterFreq: 1850,
      filterQ: 2.8,
      gainScale: 0.55,
      bgmNotes: [146.83, 220, 293.66, 220, 174.61, 261.63, 349.23, 261.63, 130.81, 196, 261.63, 196, 164.81, 246.94, 329.63, 246.94],
      bgmWave: 'sawtooth',
      bgmStepMs: 220,
      bgmVol: 0.018,
      bgmDecay: 0.19,
    },
  },
  {
    id: 'musicbox',
    name: 'Cozy music box',
    subtitle: 'Bright bell tones',
    recipe: {
      wave: 'sine',
      scale: [0, 2, 4, 7, 9, 11],
      pitchRatio: 1.5,
      detune: 2,
      bufferRate: 1.18,
      filterType: 'highshelf',
      filterFreq: 1800,
      filterQ: 0.7,
      filterGainDb: 4.5,
      gainScale: 0.9,
      bgmNotes: [783.99, 987.77, 1174.66, 987.77, 0, 783.99, 659.25, 880, 1046.5, 880, 0, 659.25],
      bgmWave: 'sine',
      bgmStepMs: 320,
      bgmVol: 0.032,
      bgmDecay: 0.36,
    },
  },
  {
    id: 'woodfish',
    name: 'Zen woodblock',
    subtitle: 'Warm hollow tap',
    recipe: {
      wave: 'sine',
      scale: [0, 2, 4, 7, 9],
      pitchRatio: 0.66,
      detune: 0,
      bufferRate: 0.82,
      filterType: 'lowpass',
      filterFreq: 1150,
      filterQ: 1.8,
      gainScale: 1.05,
      pitchDrop: 0.72,
      bgmNotes: [329.63, 0, 0, 0, 392, 0, 440, 0, 329.63, 0, 0, 0, 261.63, 0, 0, 0],
      bgmWave: 'sine',
      bgmStepMs: 390,
      bgmVol: 0.03,
      bgmDecay: 0.3,
    },
  },
];

const PACK_MAP = new Map<string, GameAudioPack>(GAME_AUDIO_PACKS.map(pack => [pack.id, pack]));

export function isBuiltInSoundPackId(value: unknown): value is BuiltInSoundPackId {
  return typeof value === 'string' && PACK_MAP.has(value);
}

export function normalizeSoundId(value: unknown): BuiltInSoundPackId {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (PACK_MAP.has(trimmed)) return trimmed as BuiltInSoundPackId;
  }
  return ORIGINAL_SOUND_ID;
}

export function soundPackFor(soundId: string | undefined): GameAudioPack {
  return PACK_MAP.get(soundId ?? '') ?? GAME_AUDIO_PACKS[0];
}

export function sanitizeBgmName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > MAX_BGM_NAME_LENGTH ? cleaned.slice(0, MAX_BGM_NAME_LENGTH) : cleaned;
}

const SKIN_SOUND_RECOMMENDATION: Record<string, BuiltInSoundPackId> = {
  // 8 shared preset skins (tile-stack, arrow-out-3d)
  'guochao-ink': 'guofeng',
  'retro-pixel': 'retro8bit',
  'hyper-cartoon': 'retro8bit',
  'wasteland-comic': 'cyber',
  'spooky-toon': 'cyber',
  'cozy-handpainted': 'musicbox',
  'tactile-toy': 'woodfish',
  'meme-doodle': 'woodfish',
  // Theme skins across the other 14 quick-remix templates
  pagoda: 'guofeng',
  ninja: 'guofeng',
  robot: 'retro8bit',
  rally: 'retro8bit',
  dino: 'retro8bit',
  pirate: 'retro8bit',
  castle: 'retro8bit',
  navy: 'retro8bit',
  jungle: 'retro8bit',
  space: 'cyber',
  lava: 'cyber',
  halloween: 'cyber',
  candy: 'musicbox',
  bakery: 'musicbox',
  xmas: 'musicbox',
  snow: 'musicbox',
  ice: 'musicbox',
  garden: 'musicbox',
  forest: 'musicbox',
  sea: 'musicbox',
  gems: 'musicbox',
  toy: 'woodfish',
  sunset: 'woodfish',
  tropic: 'woodfish',
  desert: 'woodfish',
};

/**
 * Suggests a matching built-in sound pack when the player picks a themed skin.
 * Returns `null` on `original` or AI-drawn themes so the picker stays quiet by default.
 */
export function recommendedSoundPackForSkin(skinId: string | undefined): GameAudioPack | null {
  if (!skinId || skinId === 'original' || skinId.startsWith('ai-')) return null;
  const recId = SKIN_SOUND_RECOMMENDATION[skinId];
  if (!recId || recId === ORIGINAL_SOUND_ID) return null;
  return PACK_MAP.get(recId) ?? null;
}

/** Compact JSON-serializable map of active non-original pack recipes for inline iframe injection. */
export function serializedAudioPackRecipes(): Record<string, GameAudioPackRecipe> {
  const out: Record<string, GameAudioPackRecipe> = {};
  for (const pack of GAME_AUDIO_PACKS) {
    if (pack.recipe) out[pack.id] = pack.recipe;
  }
  return out;
}
