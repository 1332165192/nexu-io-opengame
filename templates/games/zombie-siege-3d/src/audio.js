export function createAudio() {
  let context;
  let master;
  let debris;
  let muted = false;
  let lastShot = -1;
  let lastImpact = -1;
  let lastCollect = -1;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = muted ? 0 : .38;
      const limiter = context.createDynamicsCompressor();
      master.connect(limiter).connect(context.destination);
      debris = context.createBuffer(1, context.sampleRate * .35, context.sampleRate);
      const samples = debris.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function envelope(source, endOfChain, time, duration, volume) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    endOfChain.connect(gain).connect(master);
    source.start(time);
    source.stop(time + duration + .012);
    source.onended = () => {
      source.disconnect();
      if (endOfChain !== source) endOfChain.disconnect();
      gain.disconnect();
    };
  }

  function tone(time, duration, from, to, volume, shape = 'triangle') {
    const source = context.createOscillator();
    source.type = shape;
    source.frequency.setValueAtTime(from, time);
    source.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope(source, source, time, duration, volume);
  }

  function grit(time, duration, from, to, volume) {
    const source = context.createBufferSource();
    source.buffer = debris;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = .9;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + duration);
    source.connect(filter);
    envelope(source, filter, time, duration, volume);
  }

  function play(type) {
    if (!context || context.state !== 'running' || muted) return;
    const now = context.currentTime;
    if (type === 'shot' && now - lastShot > .055) {
      lastShot = now;
      grit(now, .09, 2300, 290, .32);
      tone(now, .082, 158, 51, .21, 'sawtooth');
      tone(now + .022, .043, 860, 455, .052, 'square');
    } else if (type === 'breach' && now - lastImpact > .19) {
      lastImpact = now;
      grit(now, .18, 660, 92, .28);
      tone(now, .22, 76, 28, .26);
    } else if (type === 'collect' && now - lastCollect > .085) {
      lastCollect = now;
      tone(now, .079, 780, 640, .12, 'sine');
      tone(now + .052, .12, 1170, 1090, .093);
    } else if (type === 'build') {
      grit(now, .125, 760, 2400, .17);
      tone(now, .11, 196, 182, .16, 'square');
      tone(now + .085, .13, 330, 345, .13);
      tone(now + .19, .21, 587, 568, .12);
    } else if (type === 'pulse') {
      grit(now, .31, 1700, 110, .36);
      tone(now, .51, 345, 34, .29, 'sawtooth');
      tone(now + .048, .38, 532, 94, .16);
    } else if (type === 'wave') {
      tone(now, .27, 172, 184, .14, 'sawtooth');
      tone(now + .29, .34, 225, 210, .12, 'sawtooth');
    } else if (type === 'win' || type === 'loss') {
      const notes = type === 'win' ? [196, 294, 393, 494] : [220, 164, 110, 55];
      notes.forEach((note, i) => tone(now + i * .13, .55, note, note * .99, .13));
    }
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : .38, context.currentTime, .022);
      return muted;
    },
  };
}
