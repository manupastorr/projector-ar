import type { AudioFrame, MicStatus, Settings } from '../../shared/model';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Slider 0..100 to gain; 50 is neutral. */
const gainOf = (sensitivity: number) => 2 ** ((sensitivity - 50) / 25);

/** Follows recent loudness so quiet rooms and loud clubs both fill the 0..1 range. */
class Band {
  private peak = 0.15;
  value = 0;
  update(raw: number, dt: number, gain: number) {
    this.peak = Math.max(raw, 0.08, this.peak * Math.exp(-dt / 6));
    const target = clamp01((raw / this.peak) ** 1.5 * gain * 0.9);
    const speed = target > this.value ? 40 : 9;
    this.value += (target - this.value) * (1 - Math.exp(-dt * speed));
    return this.value;
  }
}

export class AudioEngine {
  frame: AudioFrame = { bass: 0, mid: 0, treble: 0, beat: 0, beats: 0 };
  micStatus: MicStatus = 'off';
  onMicStatus?: (status: MicStatus) => void;

  private phase = 0;
  private heard: AudioFrame | null = null;
  private heardAt = -Infinity;
  private drawnAt = -Infinity;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private stream: MediaStream | null = null;
  private bins = new Uint8Array(0);
  private bands = { bass: new Band(), mid: new Band(), treble: new Band() };
  private bassAverage = 0;
  private lastBass = 0;
  private sinceBeat = 1;
  /** Goes up on every start/stop so a late permission answer can be ignored. */
  private session = 0;

  private setStatus(status: MicStatus) {
    this.micStatus = status;
    this.onMicStatus?.(status);
  }

  async startMic(deviceId?: string) {
    this.stopMic();
    const session = this.session;
    if (!navigator.mediaDevices) {
      this.setStatus('absent');
      return;
    }
    this.setStatus('pending');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        // Voice processing would flatten the music we want to measure.
        audio: {
          echoCancellation: false, noiseSuppression: false, autoGainControl: false,
          ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
        },
      });
      if (session !== this.session) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.5;
      this.bins = new Uint8Array(this.analyser.frequencyBinCount);
      this.ctx.createMediaStreamSource(stream).connect(this.analyser);
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (session === this.session) { this.stopMic(); this.setStatus('error'); }
      });
      // The browser may hold the audio engine back until a click; until then nothing is heard.
      const report = () => {
        if (session === this.session && this.ctx?.state === 'running' && this.micStatus !== 'live') this.setStatus('live');
      };
      this.ctx.onstatechange = report;
      void this.ctx.resume();
      report();
    } catch (err) {
      if (session !== this.session) return;
      console.warn('Microphone unavailable:', err);
      this.stopMic();
      this.setStatus('error');
      void this.retryWhenAllowed(deviceId);
    }
  }

  /** Starts by itself once the user allows the mic after all. */
  private async retryWhenAllowed(deviceId?: string) {
    const session = this.session;
    const permission = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).catch(() => null);
    permission?.addEventListener('change', () => {
      if (session === this.session && permission.state === 'granted') void this.startMic(deviceId);
    });
  }

  stopMic() {
    this.session++;
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    this.stream = this.ctx = this.analyser = null;
    if (this.micStatus !== 'off') this.setStatus('off');
  }

  /** Browsers may hold audio until the page gets a click or key press. */
  resume() {
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
  }

  /** Music measured by another page. Browsers allow a mic on localhost only, so the cast page has none. */
  receive(frame: AudioFrame) {
    this.heard = frame;
    this.heardAt = performance.now();
  }

  /** Keeps listening while the page draws nothing: a hidden tab, or a blackout. */
  keepUp(dt: number, s: Pick<Settings, 'audioMode' | 'bpm' | 'sensitivity'>) {
    if (performance.now() - this.drawnAt > 90) this.step(Math.min(dt, 0.1), s);
  }

  /** Once per drawn frame. */
  update(dt: number, s: Pick<Settings, 'audioMode' | 'bpm' | 'sensitivity'>) {
    this.drawnAt = performance.now();
    this.step(dt, s);
  }

  private step(dt: number, s: Pick<Settings, 'audioMode' | 'bpm' | 'sensitivity'>) {
    const gain = gainOf(s.sensitivity);
    // Without a working mic the show keeps moving on the demo beat.
    if (s.audioMode === 'mic' && this.analyser && this.ctx?.state === 'running') this.readMic(this.analyser, dt, gain);
    else if (s.audioMode === 'mic' && this.heard && performance.now() - this.heardAt < 1000) this.follow(this.heard, dt);
    else this.simulate(dt, s.bpm, gain);
  }

  private follow(heard: AudioFrame, dt: number) {
    const f = this.frame, ease = 1 - Math.exp(-dt * 30);
    for (const band of ['bass', 'mid', 'treble'] as const) f[band] += (heard[band] - f[band]) * ease;
    f.beat = heard.beats !== f.beats ? 1 : f.beat * Math.exp(-dt * 6);
    f.beats = heard.beats;
  }

  private simulate(dt: number, bpm: number, gain: number) {
    const f = this.frame;
    const before = Math.floor(this.phase);
    this.phase += (dt * bpm) / 60;
    if (Math.floor(this.phase) !== before) f.beats++;
    const q = this.phase % 1;
    const bar = this.phase % 4;
    const swell = 0.5 + 0.5 * Math.sin(this.phase * 0.39);
    const kick = Math.exp(-q * 4.5);
    const snare = Math.floor(bar) % 2 === 1 ? Math.exp(-q * 6) : 0;
    const hat = Math.exp(-((this.phase * 2 + 0.999) % 1) * 5) * (0.55 + 0.45 * swell);
    f.bass = clamp01((0.1 + 0.8 * kick) * gain);
    f.mid = clamp01((0.18 + 0.2 * swell + 0.55 * snare + 0.12 * Math.sin(this.phase * 2.1)) * gain);
    f.treble = clamp01((0.1 + 0.6 * hat + 0.15 * swell) * gain);
    f.beat = clamp01(Math.exp(-q * 4) * Math.min(1.2, gain));
  }

  private readMic(analyser: AnalyserNode, dt: number, gain: number) {
    analyser.getByteFrequencyData(this.bins);
    const hz = analyser.context.sampleRate / analyser.fftSize;
    const level = (from: number, to: number) => {
      const a = Math.max(1, Math.round(from / hz));
      const b = Math.min(this.bins.length - 1, Math.round(to / hz));
      let sum = 0;
      for (let i = a; i <= b; i++) sum += this.bins[i];
      return sum / ((b - a + 1) * 255);
    };
    const f = this.frame;
    const rawBass = level(25, 150);
    f.bass = this.bands.bass.update(rawBass, dt, gain);
    f.mid = this.bands.mid.update(level(150, 2000), dt, gain);
    f.treble = this.bands.treble.update(level(2000, 9000), dt, gain);

    // A beat is a sudden rise in bass that also stands above its recent average.
    this.sinceBeat += dt;
    const rise = rawBass - this.lastBass;
    const threshold = 0.05 / gain;
    if (this.sinceBeat > 0.25 && rise > threshold && rawBass > this.bassAverage * 1.08 + 0.02) {
      f.beat = 1;
      f.beats++;
      this.sinceBeat = 0;
    } else {
      f.beat *= Math.exp(-dt * 6);
    }
    // Compare over ~40ms, since a kick takes a few frames to build up.
    this.lastBass += (rawBass - this.lastBass) * (1 - Math.exp(-dt / 0.04));
    this.bassAverage += (rawBass - this.bassAverage) * (1 - Math.exp(-dt / 1.2));
  }
}
