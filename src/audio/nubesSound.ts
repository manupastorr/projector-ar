import type { Act } from '../effects/room';

/** What the soundtrack needs to know, once per drawn frame. */
export interface SoundCue {
  /** False fades everything out: another scene, paused, or blackout. */
  on: boolean;
  /** 0..100, from the phone. */
  volume: number;
  t: number;
  bpm: number;
  beats: number;
  /** Off while real music plays into the mic, so the two do not clash. */
  music: boolean;
  sinceSplash: number;
  walk: { act: Act; hop: number; rest: number } | null;
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
/** F, A minor, D minor, B flat: two bars each, all with a soft extra note on top. */
const CHORDS = [[53, 60, 64, 69], [57, 60, 64, 67], [50, 60, 65, 69], [58, 62, 65, 69]];
const BEATS_PER_CHORD = 8;
/** Which chord note the music box plays on each beat; null is a rest. */
const TUNE = [0, 2, 3, 1, 2, null, 3, null, 1, 3, 2, null, 0, 2, null, null];

/** The evening around Fluffy and Poni, made from oscillators and noise. No audio files. */
export class NubesSound {
  onBlocked?: (blocked: boolean) => void;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private echo!: GainNode;
  private noise!: AudioBuffer;
  private blocked = false;
  private quietSince = 0;
  private last: SoundCue | null = null;
  private nextCricket = 0;

  private start(): AudioContext {
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = new GainNode(ctx, { gain: 0 });
    // Gentle limiter, so many small sounds together never crackle.
    const limit = new DynamicsCompressorNode(ctx, { threshold: -12, ratio: 8, attack: 0.004, release: 0.2 });
    this.master.connect(limit).connect(ctx.destination);
    this.echo = new GainNode(ctx, { gain: 0.32 });
    const delay = new DelayNode(ctx, { delayTime: 0.37, maxDelayTime: 1 });
    const again = new GainNode(ctx, { gain: 0.36 }), dark = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1800 });
    this.echo.connect(delay).connect(dark).connect(this.master);
    dark.connect(again).connect(delay);

    this.noise = new AudioBuffer({ length: ctx.sampleRate * 4, sampleRate: ctx.sampleRate });
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    // Warm wind that slowly comes and goes.
    const air = new AudioBufferSourceNode(ctx, { buffer: this.noise, loop: true });
    const soft = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 380, Q: 0.4 }), wind = new GainNode(ctx, { gain: 0.05 });
    const slow = new OscillatorNode(ctx, { frequency: 0.07 }), depth = new GainNode(ctx, { gain: 0.025 });
    slow.connect(depth).connect(wind.gain);
    air.connect(soft).connect(wind).connect(this.master);
    air.start(); slow.start();
    ctx.onstatechange = () => this.report();
    return ctx;
  }

  private report() {
    const blocked = this.ctx?.state === 'suspended' && this.last?.on === true && this.last.volume > 0;
    if (blocked !== this.blocked) this.onBlocked?.((this.blocked = blocked));
  }

  /** Browsers may hold sound back until the page gets a click or key press. */
  resume() {
    if (this.last?.on && this.ctx?.state === 'suspended') void this.ctx.resume();
  }

  /** For a hidden tab: it draws no frames, so nothing else would turn the wind off. */
  hush() {
    if (!this.last) return;
    this.update({ ...this.last, on: false });
    setTimeout(() => { if (document.hidden) void this.ctx?.suspend(); }, 1500);
  }

  private envelope(at: number, attack: number, length: number, peak: number, echo: boolean) {
    const g = new GainNode(this.ctx!, { gain: 0 });
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    g.connect(this.master);
    if (echo) g.connect(this.echo);
    return g;
  }

  private tone(at: number, from: number, length: number, peak: number, o: { to?: number; attack?: number; type?: OscillatorType; echo?: boolean } = {}) {
    const osc = new OscillatorNode(this.ctx!, { type: o.type ?? 'sine', frequency: from });
    if (o.to) {
      osc.frequency.setValueAtTime(from, at);
      osc.frequency.exponentialRampToValueAtTime(o.to, at + length * 0.8);
    }
    osc.connect(this.envelope(at, o.attack ?? 0.006, length, peak, o.echo ?? false));
    osc.start(at);
    osc.stop(at + length + 0.05);
  }

  private hiss(at: number, from: number, to: number, length: number, peak: number, attack = 0.01, q = 1.2) {
    const src = new AudioBufferSourceNode(this.ctx!, { buffer: this.noise, loop: true });
    const band = new BiquadFilterNode(this.ctx!, { type: 'bandpass', Q: q });
    band.frequency.setValueAtTime(from, at);
    band.frequency.exponentialRampToValueAtTime(to, at + length);
    src.connect(band).connect(this.envelope(at, attack, length, peak, false));
    src.start(at, Math.random() * 3);
    src.stop(at + length + 0.05);
  }

  /** One music-box tooth: a soft body and a short bright edge. */
  private pluck(at: number, midi: number, peak: number) {
    this.tone(at, hz(midi), 1.9, peak, { echo: true });
    this.tone(at, hz(midi) * 3, 0.45, peak * 0.16, { echo: true });
  }

  private playBeat(at: number, beat: number, c: SoundCue) {
    const chord = CHORDS[Math.floor(beat / BEATS_PER_CHORD) % CHORDS.length], step = 60 / c.bpm;
    if (beat % BEATS_PER_CHORD === 0) {
      const length = step * BEATS_PER_CHORD * 1.25;
      for (const m of chord) this.tone(at, hz(m), length, 0.03, { type: 'triangle', attack: length * 0.3 });
    }
    const tooth = TUNE[beat % TUNE.length];
    if (tooth !== null) this.pluck(at, chord[tooth] + 12, 0.1);
    if (c.walk?.act !== 'dance' || c.walk.hop > 0) return;
    // A small party on the grass.
    this.tone(at, 105, 0.24, 0.32, { to: 48 });
    this.tone(at + step / 2, hz(chord[0] - 12), step * 0.55, 0.13, { type: 'triangle' });
    this.hiss(at + step / 2, 6500, 7500, 0.07, 0.05);
    if (beat % 2) this.pluck(at + step / 2, chord[(beat >> 1) % 4] + 24, 0.045);
  }

  update(c: SoundCue) {
    const before = this.last;
    this.last = c;
    const loud = c.on && c.volume > 0;
    if (!this.ctx) {
      if (!loud) return;
      this.start();
    }
    const ctx = this.ctx!, now = ctx.currentTime;
    if (loud !== (before?.on && before.volume > 0) || c.volume !== before?.volume) {
      // Squared, because ears hear loudness in steps, not in a straight line.
      this.master.gain.setTargetAtTime(loud ? (c.volume / 100) ** 2 * 3.6 : 0, now, 0.25);
      this.quietSince = now;
      if (loud && ctx.state === 'suspended') void ctx.resume();
    }
    this.report();
    if (!loud) {
      if (ctx.state === 'running' && now - this.quietSince > 2) void ctx.suspend();
      return;
    }
    // Nothing is queued while the browser holds sound back; it would all burst out at once.
    if (ctx.state !== 'running' || !before?.on) return;
    const at = now + 0.03;

    if (c.music && c.beats !== before.beats) this.playBeat(at, c.beats, c);
    if (c.t > this.nextCricket) {
      this.nextCricket = c.t + 1.6 + Math.random() * 3;
      const pitch = 3900 + Math.random() * 500;
      for (let i = 0; i < 4; i++) this.tone(at + i * 0.055, pitch, 0.045, 0.012);
    }

    const passed = (point: number, a: number, b: number) => a < point && b >= point;
    // Splash: the drop falls, plops, and "siii" rises like four little bells.
    if (c.sinceSplash < before.sinceSplash) this.tone(at, 1300, 0.95, 0.09, { to: 260, attack: 0.1 });
    else if (passed(0.9, before.sinceSplash, c.sinceSplash)) {
      this.tone(at, 210, 0.3, 0.35, { to: 620 });
      this.hiss(at, 2600, 500, 0.6, 0.22);
      [65, 72, 76, 81].forEach((m, i) => this.pluck(at + 0.3 + i * 0.42, m + 12, 0.13));
    }

    const w = c.walk, was = before.walk;
    if (!w || !was || w.act !== was.act) return;
    if (w.hop > 0) {
      // Two pairs of small feet.
      if (Math.floor(c.t * 5) !== Math.floor(before.t * 5)) this.tone(at, Math.floor(c.t * 5) % 2 ? 190 : 160, 0.09, 0.1, { to: 90 });
      return;
    }
    if (w.act === 'mate' && w.rest > 0.14 && w.rest < 0.9) {
      const reach = (t: number) => Math.abs(Math.sin(t * 1.5));
      if (passed(0.75, reach(before.t), reach(c.t))) this.hiss(at, 900, 2600, 0.5, 0.13, 0.3, 5);
    }
    if (w.act === 'kiss' && passed(0.48, was.rest, w.rest)) {
      this.tone(at, 420, 0.1, 0.2, { to: 1250 });
      this.hiss(at + 0.05, 2400, 3200, 0.05, 0.12);
      [81, 84, 88].forEach((m, i) => this.pluck(at + 0.18 + i * 0.13, m, 0.07));
    }
  }
}
