export class SiegeAudio {
  unlock() {
    try {
      if (!this.context) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.gain.value = 0.38;
        this.master.connect(this.context.destination);
        this.grit = this.context.createBuffer(1, this.context.sampleRate * 0.42, this.context.sampleRate);
        const samples = this.grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Gameplay remains available on devices that decline audio.
    }
  }

  tone(time, duration, shape, start, end, volume) {
    const context = this.context;
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(start, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    osc.connect(envelope).connect(this.master);
    osc.start(time);
    osc.stop(time + duration + 0.006);
  }

  noise(time, duration, frequency, volume) {
    const context = this.context;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = this.grit;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.23, time + duration);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(time);
    source.stop(time + duration);
  }

  play(type) {
    if (this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    switch (type) {
      case 'shot':
        this.noise(t, 0.105, 3300, 0.4);
        this.tone(t, 0.095, 'triangle', 166, 53, 0.25);
        break;
      case 'tower':
        this.noise(t, 0.073, 2200, 0.23);
        this.tone(t, 0.07, 'square', 112, 75, 0.07);
        break;
      case 'breach':
        if (t < (this.lastBreach || 0) + 0.13) break;
        this.lastBreach = t;
        this.noise(t, 0.19, 730, 0.48);
        this.tone(t, 0.25, 'sine', 111, 37, 0.36);
        break;
      case 'collect':
        this.tone(t, 0.09, 'triangle', 580, 850, 0.15);
        this.tone(t + 0.042, 0.15, 'sine', 1104, 920, 0.16);
        break;
      case 'trap':
      case 'pulse':
        this.noise(t, 0.23, 5400, 0.23);
        this.tone(t, 0.35, 'sawtooth', type === 'pulse' ? 235 : 480, 41, 0.18);
        break;
      case 'build':
        this.noise(t, 0.12, 1350, 0.23);
        [196, 294, 392].forEach((note, i) => this.tone(t + i * 0.055, 0.22, 'triangle', note, note * 1.06, 0.2));
        break;
      case 'wave':
        this.tone(t, 0.58, 'sawtooth', 85, 133, 0.085);
        this.tone(t + 0.16, 0.52, 'triangle', 128, 94, 0.2);
        break;
      case 'win':
      case 'loss': {
        const notes = type === 'win' ? [196, 247, 294, 392] : [165, 139, 98];
        notes.forEach((note, i) => this.tone(t + i * 0.14, 0.4, 'triangle', note, note * 0.98, 0.18));
        break;
      }
    }
  }
}
