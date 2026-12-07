/**
 * Built-in procedural WebAudio sound packs for quick-remix game templates.
 * Shared across Studio UI (per-template curated picker + tailored AI prompts),
 * runtime iframe audio morphing, and backend persistence (`GameRemixState.soundId`).
 */

export const ORIGINAL_SOUND_ID = 'original';
export const MAX_REMIX_AUDIO_BYTES = 3 * 1024 * 1024;
export const MAX_BGM_NAME_LENGTH = 64;

export type BuiltInSoundPackId =
  | 'original'
  | 'guofeng'
  | 'retro8bit'
  | 'cyber'
  | 'musicbox'
  | 'woodfish'
  | 'deepsea'
  | 'space'
  | 'candy'
  | 'crystal'
  | 'gems'
  | 'jingle'
  | 'forest'
  | 'jungle'
  | 'desert'
  | 'wardrum'
  | 'pirate'
  | 'spooky'
  | 'mech'
  | 'toyblock'
  | 'lava'
  | 'harbor';

export type AudioOscWave = 'sine' | 'triangle' | 'square' | 'sawtooth';
export type AudioFilterKind = 'allpass' | 'lowpass' | 'highshelf' | 'bandpass';
export type AudioSfxStyle =
  | 'guofeng'
  | 'retro8bit'
  | 'cyber'
  | 'musicbox'
  | 'woodfish'
  | 'bubble'
  | 'crystal'
  | 'metallic'
  | 'drum'
  | 'spooky';

export type GameAudioPackRecipe = {
  sfxStyle: AudioSfxStyle;
  wave: AudioOscWave;
  /** Semitone offsets inside one octave (0..11) used to quantize oscillator frequencies. */
  scale: readonly number[];
  /** Multiplier applied before scale quantization. */
  pitchRatio: number;
  /** Oscillator detune in cents. */
  detune: number;
  /** Fallback playback rate multiplier when blending AudioBufferSourceNode SFX. */
  bufferRate: number;
  filterType: AudioFilterKind;
  filterFreq: number;
  filterQ: number;
  /** Highshelf gain in dB when `filterType === 'highshelf'`. */
  filterGainDb?: number;
  /** Gain trim applied to morphed oscillator SFX so square/sawtooth waves match sine loudness. */
  gainScale: number;
  /** Optional pitch ratio sweep applied on short un-ramped oscillator notes (<1 drops like drum/woodblock, >1 rises like bubble pop). */
  pitchDrop?: number;
  /** Signature scale pitches (Hz) used to resynthesize pre-recorded `.mp3` SFX buffers distinctly. */
  sfxNotes: readonly number[];
  /** Looping ambient BGM melody phrase (Hz, 0 = rest). */
  bgmNotes: readonly number[];
  /** Optional warm bass/root accompaniment aligned every 4 melody steps (Hz, 0 = rest). */
  bgmBass: readonly number[];
  bgmWave: AudioOscWave;
  bgmStepMs: number;
  bgmVol: number;
  bgmDecay: number;
  /** Gentle lowpass cutoff applied to the synth BGM bus so square/sawtooth waves stay warm. */
  bgmFilterHz: number;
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
      sfxStyle: 'guofeng',
      wave: 'triangle',
      scale: [0, 2, 4, 7, 9],
      pitchRatio: 1.0,
      detune: 0,
      bufferRate: 0.96,
      filterType: 'lowpass',
      filterFreq: 2400,
      filterQ: 1.0,
      gainScale: 0.95,
      sfxNotes: [392, 440, 523.25, 587.33, 659.25, 783.99, 880, 1046.5],
      bgmNotes: [
        523.25, 0, 587.33, 659.25,
        783.99, 0, 659.25, 587.33,
        659.25, 587.33, 523.25, 440,
        392, 0, 440, 523.25,
      ],
      bgmBass: [130.81, 196, 164.81, 130.81],
      bgmWave: 'triangle',
      bgmStepMs: 300,
      bgmVol: 0.11,
      bgmDecay: 0.34,
      bgmFilterHz: 2200,
    },
  },
  {
    id: 'retro8bit',
    name: 'Retro 8-bit',
    subtitle: 'Chiptune arcade',
    recipe: {
      sfxStyle: 'retro8bit',
      wave: 'square',
      scale: [0, 2, 4, 5, 7, 9, 11],
      pitchRatio: 1.25,
      detune: 0,
      bufferRate: 1.15,
      filterType: 'lowpass',
      filterFreq: 3600,
      filterQ: 0.7,
      gainScale: 0.58,
      sfxNotes: [523.25, 587.33, 659.25, 783.99, 880, 987.77, 1046.5, 1318.51],
      bgmNotes: [
        523.25, 659.25, 783.99, 659.25,
        587.33, 739.99, 880, 739.99,
        523.25, 659.25, 1046.5, 783.99,
        659.25, 587.33, 523.25, 0,
      ],
      bgmBass: [130.81, 146.83, 130.81, 196],
      bgmWave: 'square',
      bgmStepMs: 175,
      bgmVol: 0.068,
      bgmDecay: 0.14,
      bgmFilterHz: 2600,
    },
  },
  {
    id: 'cyber',
    name: 'Cyber synth',
    subtitle: 'Synthwave pulse',
    recipe: {
      sfxStyle: 'cyber',
      wave: 'sawtooth',
      scale: [0, 2, 3, 5, 7, 8, 10],
      pitchRatio: 0.78,
      detune: 14,
      bufferRate: 0.88,
      filterType: 'lowpass',
      filterFreq: 1500,
      filterQ: 4.5,
      gainScale: 0.62,
      sfxNotes: [220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33],
      bgmNotes: [
        220, 220, 329.63, 261.63,
        196, 196, 293.66, 246.94,
        174.61, 174.61, 261.63, 220,
        164.81, 246.94, 329.63, 293.66,
      ],
      bgmBass: [110, 98, 87.31, 82.41],
      bgmWave: 'sawtooth',
      bgmStepMs: 205,
      bgmVol: 0.072,
      bgmDecay: 0.19,
      bgmFilterHz: 1500,
    },
  },
  {
    id: 'musicbox',
    name: 'Cozy music box',
    subtitle: 'Bright bell tones',
    recipe: {
      sfxStyle: 'musicbox',
      wave: 'sine',
      scale: [0, 2, 4, 7, 9, 11],
      pitchRatio: 2.0,
      detune: 2,
      bufferRate: 1.24,
      filterType: 'highshelf',
      filterFreq: 1800,
      filterQ: 0.7,
      filterGainDb: 6.0,
      gainScale: 0.95,
      sfxNotes: [783.99, 880, 987.77, 1046.5, 1174.66, 1318.51, 1567.98, 1760],
      bgmNotes: [
        783.99, 987.77, 1174.66, 987.77,
        0, 783.99, 659.25, 880,
        1046.5, 880, 0, 659.25,
        783.99, 1046.5, 1318.51, 0,
      ],
      bgmBass: [261.63, 220, 174.61, 196],
      bgmWave: 'sine',
      bgmStepMs: 295,
      bgmVol: 0.095,
      bgmDecay: 0.42,
      bgmFilterHz: 5200,
    },
  },
  {
    id: 'woodfish',
    name: 'Zen woodblock',
    subtitle: 'Warm hollow tap',
    recipe: {
      sfxStyle: 'woodfish',
      wave: 'sine',
      scale: [0, 2, 4, 7, 9],
      pitchRatio: 0.56,
      detune: 0,
      bufferRate: 0.78,
      filterType: 'lowpass',
      filterFreq: 950,
      filterQ: 3.0,
      gainScale: 1.2,
      pitchDrop: 0.58,
      sfxNotes: [293.66, 329.63, 369.99, 392, 440, 493.88],
      bgmNotes: [
        329.63, 0, 392, 0,
        440, 0, 0, 392,
        329.63, 0, 293.66, 0,
        261.63, 0, 329.63, 0,
      ],
      bgmBass: [130.81, 164.81, 146.83, 130.81],
      bgmWave: 'sine',
      bgmStepMs: 360,
      bgmVol: 0.115,
      bgmDecay: 0.32,
      bgmFilterHz: 1150,
    },
  },
  {
    id: 'deepsea',
    name: 'Deep-sea bubbles',
    subtitle: 'Bubbly sonar pop',
    recipe: {
      sfxStyle: 'bubble',
      wave: 'sine',
      scale: [0, 2, 4, 6, 7, 9, 11],
      pitchRatio: 0.84,
      detune: 6,
      bufferRate: 0.9,
      filterType: 'lowpass',
      filterFreq: 1180,
      filterQ: 3.8,
      gainScale: 1.05,
      pitchDrop: 1.62,
      sfxNotes: [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.25],
      bgmNotes: [
        293.66, 0, 440, 369.99,
        0, 493.88, 440, 0,
        329.63, 0, 493.88, 440,
        0, 369.99, 329.63, 0,
      ],
      bgmBass: [110, 146.83, 123.47, 98],
      bgmWave: 'sine',
      bgmStepMs: 340,
      bgmVol: 0.105,
      bgmDecay: 0.38,
      bgmFilterHz: 1280,
    },
  },
  {
    id: 'space',
    name: 'Space laser',
    subtitle: 'Sci-fi pulse',
    recipe: {
      sfxStyle: 'cyber',
      wave: 'sawtooth',
      scale: [0, 2, 4, 6, 7, 10],
      pitchRatio: 1.38,
      detune: 18,
      bufferRate: 1.18,
      filterType: 'bandpass',
      filterFreq: 1950,
      filterQ: 3.6,
      gainScale: 0.72,
      pitchDrop: 0.62,
      sfxNotes: [392, 440, 493.88, 554.37, 659.25, 783.99, 987.77],
      bgmNotes: [
        392, 0, 554.37, 493.88,
        659.25, 0, 554.37, 440,
        392, 493.88, 783.99, 0,
        659.25, 554.37, 493.88, 0,
      ],
      bgmBass: [98, 123.47, 110, 82.41],
      bgmWave: 'triangle',
      bgmStepMs: 225,
      bgmVol: 0.088,
      bgmDecay: 0.28,
      bgmFilterHz: 2400,
    },
  },
  {
    id: 'candy',
    name: 'Candy pop',
    subtitle: 'Bouncy sweet plink',
    recipe: {
      sfxStyle: 'bubble',
      wave: 'triangle',
      scale: [0, 2, 4, 7, 9],
      pitchRatio: 1.56,
      detune: 4,
      bufferRate: 1.22,
      filterType: 'highshelf',
      filterFreq: 2100,
      filterQ: 0.9,
      filterGainDb: 5.0,
      gainScale: 0.92,
      pitchDrop: 1.38,
      sfxNotes: [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66],
      bgmNotes: [
        523.25, 659.25, 880, 783.99,
        659.25, 783.99, 1046.5, 0,
        587.33, 783.99, 880, 659.25,
        783.99, 659.25, 523.25, 0,
      ],
      bgmBass: [196, 261.63, 220, 196],
      bgmWave: 'triangle',
      bgmStepMs: 195,
      bgmVol: 0.095,
      bgmDecay: 0.18,
      bgmFilterHz: 3800,
    },
  },
  {
    id: 'crystal',
    name: 'Ice crystal',
    subtitle: 'Shimmering frost',
    recipe: {
      sfxStyle: 'crystal',
      wave: 'sine',
      scale: [0, 2, 3, 7, 9, 10],
      pitchRatio: 2.2,
      detune: 5,
      bufferRate: 1.3,
      filterType: 'highshelf',
      filterFreq: 2400,
      filterQ: 0.8,
      filterGainDb: 7.0,
      gainScale: 0.88,
      sfxNotes: [987.77, 1108.73, 1318.51, 1479.98, 1661.22, 1975.53],
      bgmNotes: [
        1046.5, 0, 1318.51, 1567.98,
        0, 1318.51, 1174.66, 0,
        987.77, 0, 1174.66, 1479.98,
        0, 1567.98, 1318.51, 0,
      ],
      bgmBass: [261.63, 293.66, 246.94, 220],
      bgmWave: 'sine',
      bgmStepMs: 285,
      bgmVol: 0.085,
      bgmDecay: 0.44,
      bgmFilterHz: 6000,
    },
  },
  {
    id: 'gems',
    name: 'Gem cave',
    subtitle: 'Crystalline sparkle',
    recipe: {
      sfxStyle: 'crystal',
      wave: 'triangle',
      scale: [0, 2, 4, 6, 9, 11],
      pitchRatio: 1.82,
      detune: 7,
      bufferRate: 1.2,
      filterType: 'highshelf',
      filterFreq: 2000,
      filterQ: 1.2,
      filterGainDb: 5.5,
      gainScale: 0.9,
      sfxNotes: [739.99, 880, 987.77, 1108.73, 1318.51, 1479.98],
      bgmNotes: [
        739.99, 987.77, 0, 1108.73,
        1318.51, 0, 1108.73, 880,
        739.99, 0, 880, 1108.73,
        1479.98, 0, 1318.51, 0,
      ],
      bgmBass: [185, 220, 196, 164.81],
      bgmWave: 'triangle',
      bgmStepMs: 270,
      bgmVol: 0.09,
      bgmDecay: 0.38,
      bgmFilterHz: 4800,
    },
  },
  {
    id: 'jingle',
    name: 'Winter bells',
    subtitle: 'Festive chimes',
    recipe: {
      sfxStyle: 'crystal',
      wave: 'sine',
      scale: [0, 2, 4, 5, 7, 9, 11],
      pitchRatio: 1.72,
      detune: 3,
      bufferRate: 1.18,
      filterType: 'highshelf',
      filterFreq: 2200,
      filterQ: 0.7,
      filterGainDb: 6.0,
      gainScale: 0.92,
      sfxNotes: [659.25, 783.99, 880, 1046.5, 1174.66, 1318.51],
      bgmNotes: [
        659.25, 659.25, 659.25, 0,
        659.25, 783.99, 523.25, 587.33,
        659.25, 0, 698.46, 698.46,
        698.46, 659.25, 587.33, 783.99,
      ],
      bgmBass: [261.63, 196, 174.61, 196],
      bgmWave: 'sine',
      bgmStepMs: 220,
      bgmVol: 0.092,
      bgmDecay: 0.3,
      bgmFilterHz: 5400,
    },
  },
  {
    id: 'forest',
    name: 'Forest harp',
    subtitle: 'Soft mossy pluck',
    recipe: {
      sfxStyle: 'guofeng',
      wave: 'triangle',
      scale: [0, 2, 3, 5, 7, 9, 10],
      pitchRatio: 1.16,
      detune: 3,
      bufferRate: 1.02,
      filterType: 'lowpass',
      filterFreq: 1950,
      filterQ: 0.9,
      gainScale: 0.96,
      sfxNotes: [349.23, 392, 440, 523.25, 587.33, 698.46, 783.99],
      bgmNotes: [
        349.23, 440, 523.25, 0,
        587.33, 523.25, 440, 392,
        349.23, 0, 440, 587.33,
        698.46, 587.33, 523.25, 0,
      ],
      bgmBass: [146.83, 174.61, 130.81, 146.83],
      bgmWave: 'triangle',
      bgmStepMs: 315,
      bgmVol: 0.105,
      bgmDecay: 0.4,
      bgmFilterHz: 2050,
    },
  },
  {
    id: 'jungle',
    name: 'Jungle drums',
    subtitle: 'Tribal bongo',
    recipe: {
      sfxStyle: 'drum',
      wave: 'triangle',
      scale: [0, 3, 5, 7, 10],
      pitchRatio: 0.62,
      detune: 0,
      bufferRate: 0.84,
      filterType: 'bandpass',
      filterFreq: 780,
      filterQ: 2.2,
      gainScale: 1.25,
      pitchDrop: 0.48,
      sfxNotes: [196, 233.08, 261.63, 293.66, 349.23, 392],
      bgmNotes: [
        196, 293.66, 196, 0,
        261.63, 293.66, 349.23, 261.63,
        196, 0, 293.66, 261.63,
        233.08, 261.63, 196, 0,
      ],
      bgmBass: [98, 130.81, 116.54, 98],
      bgmWave: 'triangle',
      bgmStepMs: 185,
      bgmVol: 0.125,
      bgmDecay: 0.17,
      bgmFilterHz: 1100,
    },
  },
  {
    id: 'desert',
    name: 'Desert rally',
    subtitle: 'Gritty dry groove',
    recipe: {
      sfxStyle: 'drum',
      wave: 'sawtooth',
      scale: [0, 1, 4, 5, 7, 8, 10],
      pitchRatio: 0.72,
      detune: 12,
      bufferRate: 0.92,
      filterType: 'lowpass',
      filterFreq: 1320,
      filterQ: 2.6,
      gainScale: 0.72,
      pitchDrop: 0.72,
      sfxNotes: [220, 233.08, 277.18, 293.66, 329.63, 392, 440],
      bgmNotes: [
        220, 220, 277.18, 293.66,
        329.63, 293.66, 277.18, 233.08,
        220, 0, 329.63, 293.66,
        277.18, 233.08, 220, 0,
      ],
      bgmBass: [110, 110, 116.54, 110],
      bgmWave: 'sawtooth',
      bgmStepMs: 175,
      bgmVol: 0.078,
      bgmDecay: 0.16,
      bgmFilterHz: 1250,
    },
  },
  {
    id: 'wardrum',
    name: 'Battle drums',
    subtitle: 'Heavy marching hit',
    recipe: {
      sfxStyle: 'drum',
      wave: 'sawtooth',
      scale: [0, 2, 3, 5, 7, 10],
      pitchRatio: 0.48,
      detune: 8,
      bufferRate: 0.74,
      filterType: 'lowpass',
      filterFreq: 860,
      filterQ: 2.0,
      gainScale: 0.92,
      pitchDrop: 0.42,
      sfxNotes: [146.83, 164.81, 196, 220, 261.63, 293.66],
      bgmNotes: [
        146.83, 0, 146.83, 220,
        196, 0, 174.61, 164.81,
        146.83, 146.83, 220, 0,
        261.63, 220, 196, 0,
      ],
      bgmBass: [73.42, 73.42, 87.31, 82.41],
      bgmWave: 'triangle',
      bgmStepMs: 210,
      bgmVol: 0.13,
      bgmDecay: 0.24,
      bgmFilterHz: 920,
    },
  },
  {
    id: 'pirate',
    name: 'Pirate shanty',
    subtitle: 'Jaunty accordion',
    recipe: {
      sfxStyle: 'retro8bit',
      wave: 'square',
      scale: [0, 2, 3, 5, 7, 9, 10],
      pitchRatio: 0.94,
      detune: 22,
      bufferRate: 1.0,
      filterType: 'bandpass',
      filterFreq: 2100,
      filterQ: 1.6,
      gainScale: 0.64,
      sfxNotes: [293.66, 329.63, 349.23, 392, 440, 523.25, 587.33],
      bgmNotes: [
        293.66, 349.23, 440, 392,
        349.23, 329.63, 293.66, 0,
        392, 440, 523.25, 440,
        392, 349.23, 329.63, 293.66,
      ],
      bgmBass: [146.83, 130.81, 196, 146.83],
      bgmWave: 'square',
      bgmStepMs: 185,
      bgmVol: 0.068,
      bgmDecay: 0.17,
      bgmFilterHz: 1950,
    },
  },
  {
    id: 'spooky',
    name: 'Spooky haunt',
    subtitle: 'Haunted organ',
    recipe: {
      sfxStyle: 'spooky',
      wave: 'triangle',
      scale: [0, 2, 3, 5, 7, 8, 11],
      pitchRatio: 0.86,
      detune: 28,
      bufferRate: 0.82,
      filterType: 'bandpass',
      filterFreq: 1380,
      filterQ: 2.8,
      gainScale: 0.96,
      pitchDrop: 0.84,
      sfxNotes: [246.94, 261.63, 311.13, 329.63, 392, 415.3, 493.88],
      bgmNotes: [
        261.63, 311.13, 392, 415.3,
        392, 0, 311.13, 246.94,
        261.63, 392, 493.88, 0,
        415.3, 392, 311.13, 246.94,
      ],
      bgmBass: [130.81, 123.47, 103.83, 98],
      bgmWave: 'triangle',
      bgmStepMs: 255,
      bgmVol: 0.1,
      bgmDecay: 0.34,
      bgmFilterHz: 1650,
    },
  },
  {
    id: 'mech',
    name: 'Mech click',
    subtitle: 'Crisp metal switches',
    recipe: {
      sfxStyle: 'metallic',
      wave: 'square',
      scale: [0, 2, 5, 7, 10],
      pitchRatio: 1.44,
      detune: 9,
      bufferRate: 1.12,
      filterType: 'bandpass',
      filterFreq: 2650,
      filterQ: 4.8,
      gainScale: 0.72,
      pitchDrop: 0.68,
      sfxNotes: [440, 523.25, 587.33, 783.99, 880, 1046.5],
      bgmNotes: [
        440, 0, 587.33, 440,
        523.25, 0, 783.99, 587.33,
        440, 523.25, 0, 587.33,
        880, 0, 783.99, 523.25,
      ],
      bgmBass: [110, 146.83, 130.81, 110],
      bgmWave: 'square',
      bgmStepMs: 165,
      bgmVol: 0.06,
      bgmDecay: 0.1,
      bgmFilterHz: 2800,
    },
  },
  {
    id: 'toyblock',
    name: 'Toy blocks',
    subtitle: 'Playful wooden clack',
    recipe: {
      sfxStyle: 'woodfish',
      wave: 'sine',
      scale: [0, 2, 4, 7, 9],
      pitchRatio: 1.16,
      detune: 0,
      bufferRate: 1.06,
      filterType: 'lowpass',
      filterFreq: 1680,
      filterQ: 2.6,
      gainScale: 1.12,
      pitchDrop: 0.68,
      sfxNotes: [440, 493.88, 554.37, 659.25, 739.99, 880],
      bgmNotes: [
        440, 554.37, 659.25, 0,
        739.99, 659.25, 554.37, 493.88,
        440, 0, 659.25, 554.37,
        493.88, 554.37, 440, 0,
      ],
      bgmBass: [220, 185, 164.81, 220],
      bgmWave: 'sine',
      bgmStepMs: 215,
      bgmVol: 0.11,
      bgmDecay: 0.19,
      bgmFilterHz: 1850,
    },
  },
  {
    id: 'lava',
    name: 'Lava bass',
    subtitle: 'Volcanic rumble',
    recipe: {
      sfxStyle: 'cyber',
      wave: 'sawtooth',
      scale: [0, 1, 3, 5, 7, 8, 10],
      pitchRatio: 0.5,
      detune: 16,
      bufferRate: 0.72,
      filterType: 'lowpass',
      filterFreq: 780,
      filterQ: 4.8,
      gainScale: 0.85,
      pitchDrop: 0.62,
      sfxNotes: [130.81, 138.59, 155.56, 174.61, 196, 233.08],
      bgmNotes: [
        130.81, 130.81, 155.56, 138.59,
        130.81, 0, 196, 174.61,
        130.81, 138.59, 155.56, 0,
        174.61, 155.56, 138.59, 0,
      ],
      bgmBass: [65.41, 69.3, 77.78, 65.41],
      bgmWave: 'sawtooth',
      bgmStepMs: 230,
      bgmVol: 0.095,
      bgmDecay: 0.28,
      bgmFilterHz: 760,
    },
  },
  {
    id: 'harbor',
    name: 'Sunset harbor',
    subtitle: 'Warm coastal chime',
    recipe: {
      sfxStyle: 'musicbox',
      wave: 'sine',
      scale: [0, 2, 4, 7, 9],
      pitchRatio: 1.28,
      detune: 4,
      bufferRate: 0.98,
      filterType: 'lowpass',
      filterFreq: 2600,
      filterQ: 0.7,
      gainScale: 1.0,
      sfxNotes: [440, 493.88, 554.37, 659.25, 739.99, 880, 987.77],
      bgmNotes: [
        440, 0, 554.37, 659.25,
        0, 739.99, 659.25, 554.37,
        493.88, 0, 554.37, 659.25,
        0, 554.37, 493.88, 440,
      ],
      bgmBass: [164.81, 185, 146.83, 164.81],
      bgmWave: 'sine',
      bgmStepMs: 310,
      bgmVol: 0.105,
      bgmDecay: 0.4,
      bgmFilterHz: 2500,
    },
  },
];

/** Default 6-pack fallback when a template has no dedicated curation or `remix.sounds` list. */
export const DEFAULT_SOUND_PACK_IDS: readonly BuiltInSoundPackId[] = [
  'original',
  'guofeng',
  'retro8bit',
  'cyber',
  'musicbox',
  'woodfish',
];

/**
 * Per-template curated sound pack lineups matching each template's own skin themes & gameplay vibe.
 * - The 14 single-file HTML templates get 4 packs aligned with their prebuilt skin themes.
 * - The 8 multi-skin puzzle/arcade templates get 6 distinct tactile packs tailored to their feel.
 */
export const TEMPLATE_SOUND_PACKS: Readonly<Record<string, readonly BuiltInSoundPackId[]>> = {
  // 14 themed HTML templates (aligned to each game's prebuilt themes)
  'gold-miner': ['original', 'deepsea', 'space', 'candy'],
  'lantern-hop': ['original', 'jingle', 'space', 'deepsea'],
  'comet-guard': ['original', 'deepsea', 'candy', 'forest'],
  'neon-drift': ['original', 'desert', 'crystal', 'toyblock'],
  'gate-legion': ['original', 'mech', 'pirate', 'guofeng'],
  'pin-rescue': ['original', 'space', 'candy', 'deepsea'],
  'sky-runner': ['original', 'jungle', 'crystal', 'candy'],
  'skyline-courier': ['original', 'jungle', 'crystal', 'desert'],
  'glyph-garden': ['original', 'gems', 'deepsea', 'musicbox'],
  'lane-turret': ['original', 'pirate', 'forest', 'wardrum'],
  'slime-swell': ['original', 'jungle', 'spooky', 'candy'],
  'stack-the-moon': ['original', 'candy', 'crystal', 'guofeng'],
  'starlight-bastion': ['original', 'forest', 'lava', 'crystal'],
  tidebreaker: ['original', 'crystal', 'deepsea', 'harbor'],

  // 8 multi-skin WeChat Top 10 templates (6 tactile packs per game)
  'tile-stack': ['original', 'guofeng', 'woodfish', 'musicbox', 'spooky', 'retro8bit'],
  'screw-puzzle': ['original', 'mech', 'toyblock', 'woodfish', 'cyber', 'gems'],
  '3d-mahjong': ['original', 'guofeng', 'woodfish', 'gems', 'toyblock', 'spooky'],
  'arrow-out-3d': ['original', 'crystal', 'space', 'mech', 'musicbox', 'retro8bit'],
  'block-blast': ['original', 'retro8bit', 'candy', 'cyber', 'toyblock', 'lava'],
  'bus-queue-sort': ['original', 'harbor', 'candy', 'retro8bit', 'musicbox', 'mech'],
  'knit-yarn-unravel': ['original', 'musicbox', 'forest', 'jingle', 'woodfish', 'candy'],
  'parking-jam-hero': ['original', 'desert', 'mech', 'toyblock', 'retro8bit', 'cyber'],
};

const DEFAULT_AUDIO_EXAMPLES = [
  'Cyberpunk neon synthwave',
  'Kyoto tea house guzheng',
  'Retro arcade 8-bit adventure',
  'Cozy cafe music box',
] as const;

const OCEAN_TREASURE_EXAMPLES = [
  'Deep-sea treasure sonar ambient',
  'Playful candy island marimba',
  'Sci-fi asteroid synth groove',
  'Warm sunset harbor acoustic',
] as const;

const RACING_TRAFFIC_EXAMPLES = [
  'Midnight highway synthwave',
  'Dusty desert rally rock groove',
  'Upbeat sunny city arcade pop',
  'Snowy night lo-fi electronic',
] as const;

const SHOOTER_STRATEGY_EXAMPLES = [
  'Epic orbital battle synth',
  'Taiko drums & medieval brass',
  'Jaunty pirate sea-shanty accordion',
  'Mystic dusk forest harp',
] as const;

const COZY_WORLD_EXAMPLES = [
  'Cozy cafe music box',
  'Festive lantern winter bells',
  'Sparkling crystal cave chimes',
  'Playful spooky Halloween organ',
] as const;

const WORKSHOP_TACTILE_EXAMPLES = [
  'Crisp minimalist lo-fi workshop',
  'Kyoto tea house guzheng',
  'Retro arcade 8-bit adventure',
  'Bouncy candy puzzle chiptune',
] as const;

const TEMPLATE_AUDIO_EXAMPLES: Readonly<Record<string, readonly string[]>> = {
  'gold-miner': OCEAN_TREASURE_EXAMPLES,
  'pin-rescue': OCEAN_TREASURE_EXAMPLES,
  tidebreaker: OCEAN_TREASURE_EXAMPLES,
  'neon-drift': RACING_TRAFFIC_EXAMPLES,
  'sky-runner': RACING_TRAFFIC_EXAMPLES,
  'skyline-courier': RACING_TRAFFIC_EXAMPLES,
  'parking-jam-hero': RACING_TRAFFIC_EXAMPLES,
  'bus-queue-sort': RACING_TRAFFIC_EXAMPLES,
  'comet-guard': SHOOTER_STRATEGY_EXAMPLES,
  'starlight-bastion': SHOOTER_STRATEGY_EXAMPLES,
  'gate-legion': SHOOTER_STRATEGY_EXAMPLES,
  'lane-turret': SHOOTER_STRATEGY_EXAMPLES,
  'knit-yarn-unravel': COZY_WORLD_EXAMPLES,
  'glyph-garden': COZY_WORLD_EXAMPLES,
  'stack-the-moon': COZY_WORLD_EXAMPLES,
  'lantern-hop': COZY_WORLD_EXAMPLES,
  'slime-swell': COZY_WORLD_EXAMPLES,
  'screw-puzzle': WORKSHOP_TACTILE_EXAMPLES,
  'block-blast': WORKSHOP_TACTILE_EXAMPLES,
  'arrow-out-3d': WORKSHOP_TACTILE_EXAMPLES,
};

/** Built-in templates known to ship their own looping background music (also detected dynamically at runtime). */
export const TEMPLATES_WITH_NATIVE_BGM: ReadonlySet<string> = new Set([
  'tile-stack',
  'bus-queue-sort',
]);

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

/**
 * Returns the curated sound packs to display for a template.
 * Priority: explicit `remix.sounds` from `game.json` -> `TEMPLATE_SOUND_PACKS[templateId]` -> `DEFAULT_SOUND_PACK_IDS`.
 * Always keeps `original` first and preserves an already-selected legacy `activeSoundId` if saved on an older copy.
 */
export function soundPacksForTemplate(
  templateId: string | undefined,
  explicitIds?: readonly string[],
  activeSoundId?: string,
): GameAudioPack[] {
  const validExplicit = (explicitIds ?? []).filter(isBuiltInSoundPackId);
  const source: readonly BuiltInSoundPackId[] = validExplicit.length > 0
    ? validExplicit
    : (templateId && TEMPLATE_SOUND_PACKS[templateId]) || DEFAULT_SOUND_PACK_IDS;
  const seen = new Set<BuiltInSoundPackId>();
  const ordered: BuiltInSoundPackId[] = [];
  const push = (id: BuiltInSoundPackId) => {
    if (seen.has(id) || !PACK_MAP.has(id)) return;
    seen.add(id);
    ordered.push(id);
  };
  push(ORIGINAL_SOUND_ID);
  for (const id of source) push(id);
  if (activeSoundId && isBuiltInSoundPackId(activeSoundId)) push(activeSoundId);
  return ordered.map(id => PACK_MAP.get(id)!);
}

/** Returns 4 English i18n example prompts tailored to the template's genre and mood. */
export function audioExamplesForTemplate(templateId: string | undefined): readonly string[] {
  return (templateId && TEMPLATE_AUDIO_EXAMPLES[templateId]) || DEFAULT_AUDIO_EXAMPLES;
}

export function sanitizeBgmName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > MAX_BGM_NAME_LENGTH ? cleaned.slice(0, MAX_BGM_NAME_LENGTH) : cleaned;
}

const SKIN_SOUND_RECOMMENDATION: Record<string, BuiltInSoundPackId> = {
  // 8 shared preset skins (PR #422 & PR #441)
  'guochao-ink': 'guofeng',
  'retro-pixel': 'retro8bit',
  'hyper-cartoon': 'candy',
  'wasteland-comic': 'cyber',
  'spooky-toon': 'spooky',
  'cozy-handpainted': 'musicbox',
  'tactile-toy': 'toyblock',
  'meme-doodle': 'woodfish',
  // Theme skins across the other 14 quick-remix templates
  pagoda: 'guofeng',
  ninja: 'guofeng',
  robot: 'mech',
  rally: 'desert',
  dino: 'jungle',
  pirate: 'pirate',
  castle: 'wardrum',
  navy: 'pirate',
  jungle: 'jungle',
  space: 'space',
  lava: 'lava',
  halloween: 'spooky',
  candy: 'candy',
  bakery: 'musicbox',
  xmas: 'jingle',
  snow: 'crystal',
  ice: 'crystal',
  garden: 'forest',
  forest: 'forest',
  sea: 'deepsea',
  gems: 'gems',
  toy: 'toyblock',
  sunset: 'harbor',
  tropic: 'deepsea',
  desert: 'desert',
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

/** Guesses a fitting SFX voice pack from a free-text AI music prompt so clicks match the generated track. */
export function matchSoundPackForPrompt(prompt: string): BuiltInSoundPackId | null {
  const text = prompt.toLowerCase();
  if (/古风|古筝|国潮|竹笛|修仙|琵琶|京都|茶室|忍者|宝塔|guzheng|koto|bamboo|zen flute|oriental|ninja|pagoda/.test(text)) return 'guofeng';
  if (/深海|海底|气泡|海洋|声呐|deep-?sea|ocean|underwater|sonar|bubble|lagoon/.test(text)) return 'deepsea';
  if (/港湾|日落|海风|harbor|sunset|coastal/.test(text)) return 'harbor';
  if (/太空|宇宙|星球|激光|轨道|陨石|space|orbital|asteroid|sci-?fi|laser|galaxy/.test(text)) return 'space';
  if (/糖果|甜品|蛋糕|马林巴|candy|sweet|marimba|bakery|cake/.test(text)) return 'candy';
  if (/圣诞|冬日|铃铛|雪橇|灯笼|christmas|xmas|festive|sleigh|winter bell|jingle/.test(text)) return 'jingle';
  if (/宝石|矿洞|水晶|gem|crystal cave|diamond|jewel/.test(text)) return 'gems';
  if (/冰雪|雪夜|冰霜|雪地|snow|frost|ice|polar|glacier/.test(text)) return 'crystal';
  if (/森林|竖琴|花园|田园|forest|harp|moss|meadow|garden/.test(text)) return 'forest';
  if (/丛林|部落|邦戈|恐龙|jungle|tribal|bongo|dino/.test(text)) return 'jungle';
  if (/沙漠|荒漠|拉力|desert|rally|dune|dusty/.test(text)) return 'desert';
  if (/战鼓|太鼓|中世纪|古堡|战争|taiko|battle drum|war drum|medieval|castle|brass/.test(text)) return 'wardrum';
  if (/海盗|手风琴|酒馆|航海|pirate|shanty|accordion|naval/.test(text)) return 'pirate';
  if (/万圣|幽灵|阴森|鬼|管风琴|halloween|spooky|haunt|ghost|organ/.test(text)) return 'spooky';
  if (/熔岩|火山|重低音|lava|volcan|magma|rumble/.test(text)) return 'lava';
  if (/机械|车间|金属|螺丝|键盘|机器人|workshop|mech|metal|robot|industrial|switch/.test(text)) return 'mech';
  if (/积木|玩具|toy|block|brick/.test(text)) return 'toyblock';
  if (/8-?bit|像素|红白机|街机|复古|chiptune|arcade|nes|pixel|retro/.test(text)) return 'retro8bit';
  if (/赛博|电音|霓虹|合成器|电子|科幻|废土|公路|cyber|synth|neon|edm|techno|highway/.test(text)) return 'cyber';
  if (/八音盒|治愈|温馨|咖啡|童话|绘本|music\s*box|lullaby|cozy|cafe|bell|piano|fairy/.test(text)) return 'musicbox';
  if (/木鱼|禅|解压|敲击|冥想|woodblock|temple|lo-?fi|calm|ambient/.test(text)) return 'woodfish';
  return null;
}

/** Compact JSON-serializable map of active non-original pack recipes for inline iframe injection. */
export function serializedAudioPackRecipes(): Record<string, GameAudioPackRecipe> {
  const out: Record<string, GameAudioPackRecipe> = {};
  for (const pack of GAME_AUDIO_PACKS) {
    if (pack.recipe) out[pack.id] = pack.recipe;
  }
  return out;
}
