export function createAudio() {
  let context;
  let gain;
  let air;
  let airFilter;
  let enabled = true;

  function wake() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      gain = context.createGain();
      gain.gain.value = enabled ? 0.37 : 0;
      gain.connect(context.destination);
      airFilter = context.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.value = 720;
      airFilter.Q.value = 0.45;
      air = context.createGain();
      air.gain.value = 0;
      airFilter.connect(air).connect(gain);
      windNoise(true).connect(airFilter);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function windNoise(loop, duration = 2.4) {
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * duration), context.sampleRate);
    const samples = buffer.getChannelData(0);
    let previous = 0;
    for (let i = 0; i < samples.length; i++) {
      previous = previous * 0.80 + (Math.random() * 2 - 1) * 0.20;
      samples[i] = previous;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.start();
    return source;
  }

  function tone(from, to, delay, duration, volume, type = 'sine') {
    const at = context.currentTime + delay;
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration * 0.85);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.018);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    osc.connect(envelope).connect(gain);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  function rush(from, to, volume, duration) {
    const at = context.currentTime;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    windNoise(false, duration).connect(filter).connect(envelope).connect(gain);
  }

  function play(event) {
    if (!context || !enabled) return;
    switch (event.type) {
      case 'jump': rush(190, 2600, 0.65, 0.63); break;
      case 'ring': {
        const pitch = [659, 740, 831, 988, 1109, 1318, 1480][Math.min(event.combo - 1, 6)];
        tone(pitch, pitch * 0.998, 0, 0.31, 0.27, 'triangle');
        tone(pitch * 1.502, pitch * 1.50, 0.05, 0.23, 0.12);
        tone(pitch * 2.41, pitch * 2.37, 0.008, 0.09, 0.07);
        break;
      }
      case 'miss': tone(350, 218, 0, 0.19, 0.14, 'triangle'); break;
      case 'chute':
        rush(3600, 330, 1.15, 0.55);
        tone(180, 69, 0.045, 0.21, 0.23);
        break;
      case 'crash':
        rush(1300, 92, 1.25, 0.49);
        tone(95, 37, 0, 0.36, 0.31, 'triangle');
        break;
      case 'land':
        rush(860, 160, 0.56, 0.26);
        (event.bullseye ? [392, 494, 587, 784] : [392, 494, 587]).forEach((note, i) =>
          tone(note, note, i * 0.105 + 0.04, 0.42, 0.19, 'triangle'));
        break;
    }
  }

  function setAir(playing, chute) {
    if (!context) return;
    const at = context.currentTime;
    air.gain.setTargetAtTime(playing ? (chute ? 0.18 : 0.47) : 0, at, 0.18);
    airFilter.frequency.setTargetAtTime(chute ? 315 : 840, at, 0.24);
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) wake();
    if (gain) gain.gain.setTargetAtTime(enabled ? 0.37 : 0, context.currentTime, 0.06);
    return enabled;
  }

  return { wake, play, setAir, toggle };
}
