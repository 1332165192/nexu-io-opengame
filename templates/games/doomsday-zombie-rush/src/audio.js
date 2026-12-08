export class BarricadeAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      const context = new Audio();
      this.context = context;
      this.master = context.createGain();
      this.master.gain.value = this.muted ? 0 : 0.46;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -18;
      this.master.connect(limiter).connect(context.destination);
      this.grit = context.createBuffer(1, Math.floor(context.sampleRate * 0.4), context.sampleRate);
      const data = this.grit.getChannelData(0);
      for (let index = 0; index < data.length; index++) data[index] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(value) {
    this.muted = value;
    if (this.context) this.master.gain.setTargetAtTime(value ? 0 : 0.46, this.context.currentTime, 0.02);
  }

  tone(from, to, length, volume, shape = 'triangle', delay = 0) {
    const context = this.context;
    const at = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + length);
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(at);
    oscillator.stop(at + length + 0.01);
  }

  noise(frequency, length, volume, shape = 'bandpass') {
    const context = this.context;
    const at = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = this.grit;
    filter.type = shape;
    filter.frequency.value = frequency;
    filter.Q.value = 0.75;
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(at, Math.random() * 0.025);
    source.stop(at + length + 0.01);
  }

  play(event) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    switch (event.type) {
      case 'shot':
        this.noise(event.sentry ? 3100 : 1040, event.sentry ? 0.055 : 0.095, event.sentry ? 0.22 : 0.43);
        this.tone(event.sentry ? 226 : 124, 46, 0.085, 0.22);
        break;
      case 'kill':
        this.noise(event.variant === 'brute' ? 240 : 490, 0.13, 0.17, 'lowpass');
        break;
      case 'cash':
        this.tone(720, 910, 0.065, 0.11, 'sine');
        this.tone(1080, 1190, 0.10, 0.09, 'sine', 0.043);
        break;
      case 'build':
        this.noise(1400, 0.17, 0.23);
        this.tone(145, 63, 0.25, 0.34);
        this.tone(490, 780, 0.23, 0.18, 'triangle', 0.11);
        break;
      case 'wave':
        this.tone(180, 93, 0.29, 0.23, 'sawtooth');
        this.tone(180, 89, 0.42, 0.21, 'sawtooth', 0.34);
        break;
      case 'damage':
        this.noise(event.player ? 520 : 290, 0.16, 0.22, 'lowpass');
        break;
      case 'end':
        [196, event.win ? 294 : 156, event.win ? 392 : 98].forEach((pitch, index) =>
          this.tone(pitch, pitch * 0.98, 0.38, 0.16, 'triangle', index * 0.13));
        break;
      default:
        break;
    }
  }
}
