import { useEffect, useRef, type CSSProperties } from 'react';
import { SCENES, type Surface } from '../../shared/model';
import type { AudioEngine } from '../audio/engine';
import type { NubesSound } from '../audio/nubesSound';
import type { StudioClient } from '../client';
import { shownSurfaces, useSnapshot } from '../client';
import { effectFor } from '../effects';
import { createRoom, stopsOf, walkAt } from '../effects/room';
import { EffectRunner, ShowClock } from '../effects/runner';
import { flatSize, quadPixels, solveHomography, surfaceBounds, toMatrix3d, type Size } from './geometry';

const MAX_PIXELS = 1920 * 1080;

function placement(s: Surface, v: Size): CSSProperties {
  const { w, h } = flatSize(s, v);
  if (s.kind === 'spot') {
    const b = surfaceBounds(s, v);
    return { width: w, height: h, transform: `translate(${b.x}px,${b.y}px)`, borderRadius: '50%' };
  }
  const m = solveHomography(w, h, quadPixels(s, v));
  return m ? { width: w, height: h, transform: toMatrix3d(m) } : { display: 'none' };
}

/**
 * Lowers canvas detail when the machine cannot keep up. If less detail does not help
 * (for example a 30 Hz projector), it goes back to full detail and stops trying.
 */
class QualityGovernor {
  quality = 1;
  private frames = 0;
  private time = 0;
  private before: number | null = null;
  private done = false;
  update(dt: number) {
    if (this.done || dt > 0.2) return;
    this.frames++;
    this.time += dt;
    if (this.frames < 150) return;
    const average = this.time / this.frames;
    this.frames = this.time = 0;
    if (this.before !== null && average > this.before * 0.92) {
      this.quality /= 0.75;
      this.done = true;
    } else if (average > 0.022 && this.quality > 0.45) {
      this.before = average;
      this.quality *= 0.75;
    } else {
      this.before = null;
    }
  }
}

export function Stage({ client, engine, sound, size }: { client: StudioClient; engine: AudioEngine; sound: NubesSound; size: Size }) {
  const snap = useSnapshot(client);
  const { state } = snap;
  const surfaces = shownSurfaces(snap);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const sizeRef = useRef(size);
  sizeRef.current = size;

  useEffect(() => {
    const clock = new ShowClock();
    const governor = new QualityGovernor();
    const runners = new Map<string, EffectRunner>();
    let raf = 0;
    let last = performance.now();
    let blackSince: number | null = null;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const elapsed = Math.max(0, (now - last) / 1000);
      last = now;
      const { state: s } = client.snapshot;
      blackSince = s.blackout ? (blackSince ?? now) : null;
      const dt = Math.min(elapsed, 0.05);
      const surfaces = shownSurfaces(client.snapshot);
      const stops = stopsOf({ surfaces, stage: sizeRef.current });
      sound.update({
        on: SCENES[s.scene].id === 'nubes' && s.playing && !s.blackout && !s.calibration && !document.hidden,
        volume: s.volume, t: clock.t, bpm: s.bpm, beats: engine.frame.beats, music: s.audioMode === 'demo',
        sinceSplash: clock.sinceSplash, walk: stops.length ? walkAt(stops, clock.t, sizeRef.current) : null,
      });
      // Once fully dark there is nothing to draw, so let the machine rest.
      if (blackSince !== null && now - blackSince > 500) return;
      governor.update(elapsed);
      if (s.playing) engine.update(dt, s);
      const tick = clock.tick(dt, s.playing, s.splashId);
      const audio = engine.frame;
      const ratio = Math.min(devicePixelRatio || 1, 2) * governor.quality;

      for (const id of runners.keys()) if (!canvases.current.has(id)) runners.delete(id);
      for (const surface of surfaces) {
        const canvas = canvases.current.get(surface.id);
        const ctx = canvas?.getContext('2d', { alpha: false });
        if (!canvas || !ctx || !surface.visible) continue;
        const flat = flatSize(surface, sizeRef.current);
        const scale = Math.min(ratio, Math.sqrt(MAX_PIXELS / (flat.w * flat.h)));
        // Steps of 16 keep a drag from reallocating the canvas on every pixel.
        const w = Math.max(16, Math.ceil((flat.w * scale) / 16) * 16);
        const h = Math.max(16, Math.ceil((flat.h * scale) / 16) * 16);
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        let runner = runners.get(surface.id);
        if (!runner) runners.set(surface.id, (runner = new EffectRunner()));
        runner.draw(ctx, effectFor(surface, s.scene), {
          ...tick, ...audio, beat: Math.max(audio.beat, tick.burst), vortex: s.vortex, index: surface.index,
          room: createRoom(surfaces, surface, sizeRef.current, { w, h }),
        }, now);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [client, engine, sound]);

  return (
    <div className="stage" style={{ opacity: state.brightness / 100 }}>
      {surfaces.map((s) => (
        <canvas key={s.id} data-surface={s.name} style={{ ...placement(s, size), ...(s.visible ? {} : { display: 'none' }) }}
          ref={(el) => {
            if (el) canvases.current.set(s.id, el);
            return () => { canvases.current.delete(s.id); };
          }} />
      ))}
    </div>
  );
}
