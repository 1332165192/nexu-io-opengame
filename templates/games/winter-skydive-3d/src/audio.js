export class FlightAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.ctx) {
      const ctx = this.ctx = new Context();
      this.output = ctx.createGain();
      this.output.gain.value = 0.5;
      this.output.connect(ctx.destination);
      const samples = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = samples.getChannelData(0);
      let air = 0;
      for (let i = 0; i < data.length; i++) {
        air = (air + (Math.random() * 2 - 1) * 0.025) / 1.025;
        data[i] = air * 5;
      }
      const loop = ctx.createBufferSource();
      loop.buffer = samples;
      loop.loop = true;
      this.filter = ctx.createBiquadFilter();
      this.filter.type = 'bandpass';
      this.filter.Q.value = 0.58;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0;
      loop.connect(this.filter).connect(this.windGain).connect(this.output);
      loop.start();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this.output.gain.setTargetAtTime(0.5, this.ctx.currentTime, 0.035);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    else if (this.ctx) this.output.gain.setTargetAtTime(0, this.ctx.currentTime, 0.035);
  }

  wind(playing, deployed, steering) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(playing ? (deployed ? 0.1 : 0.23) : 0, now, 0.16);
    this.filter.frequency.setTargetAtTime((deployed ? 230 : 510) + Math.abs(steering) * 16, now, 0.15);
  }

  tone(frequency, end, start, length, volume, wave = 'sine') {
    const oscillator = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + length);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.025);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(start);
    oscillator.stop(start + length + 0.015);
  }

  cue(type, combo = 1) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (type === 'start') {
      this.tone(168, 80, now, 0.42, 0.13, 'triangle');
    } else if (type === 'ring') {
      const notes = [523.25, 587.33, 659.25, 783.99, 880];
      const note = notes[Math.min(combo - 1, notes.length - 1)];
      this.tone(note * 0.94, note, now, 0.27, 0.18, 'triangle');
      this.tone(note * 1.5, note * 1.5, now + 0.048, 0.26, 0.09);
    } else if (type === 'chute') {
      this.tone(117, 43, now, 0.37, 0.26, 'triangle');
      this.tone(315, 520, now + 0.12, 0.42, 0.09);
    } else if (type === 'land') {
      [392, 523.25, 659.25, 783.99].forEach((note, i) => this.tone(note, note, now + i * 0.09, 0.45, 0.12, 'triangle'));
    } else if (type === 'crash') {
      this.tone(155, 37, now, 0.48, 0.21, 'triangle');
      this.tone(58, 39, now + 0.045, 0.27, 0.14, 'square');
    }
  }
}
