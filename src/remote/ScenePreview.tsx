import { useEffect, useRef } from 'react';
import { createDefaultLayout, type Layout, type Settings } from '../../shared/model';
import { AudioEngine } from '../audio/engine';
import { effectFor } from '../effects';
import { createRoom } from '../effects/room';
import { EffectRunner, ShowClock } from '../effects/runner';
import { surfaceBounds } from '../projector/geometry';

export interface PreviewInput extends Pick<Settings, 'scene' | 'playing' | 'vortex' | 'bpm' | 'sensitivity'> {
  splashId: number;
  layout?: Layout;
}
const STARTER = createDefaultLayout();

/** Small live picture of a scene, drawn with the projector's own effects. */
export function ScenePreview({ input, width, fps }: { input: PreviewInput; width: number; fps: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(input);
  latest.current = input;

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    const part = document.createElement('canvas');
    const pctx = part.getContext('2d', { alpha: false })!;
    const engine = new AudioEngine();
    const clock = new ShowClock();
    const runners = new Map<string, EffectRunner>();
    const rate = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : fps;
    let onScreen = true;
    let raf = 0;
    let last = 0;
    const observer = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; });
    observer.observe(canvas);

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!onScreen || now - last < 1000 / rate - 4) return;
      const dt = Math.min(0.12, (now - last) / 1000);
      last = now;
      const s = latest.current;
      if (s.playing) engine.update(dt, { audioMode: 'demo', bpm: s.bpm, sensitivity: s.sensitivity });
      const tick = clock.tick(dt, s.playing, s.splashId);
      const audio = engine.frame;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const { surfaces } = s.layout ?? STARTER;
      for (const id of runners.keys()) if (!surfaces.some((x) => x.id === id)) runners.delete(id);
      for (const surface of surfaces) {
        if (!surface.visible) continue;
        // At this size a plain box is close enough to the warped shape.
        const b = surfaceBounds(surface, { w: canvas.width, h: canvas.height });
        part.width = Math.min(1024, Math.max(8, Math.round(b.w)));
        part.height = Math.min(1024, Math.max(8, Math.round(b.h)));
        let runner = runners.get(surface.id);
        if (!runner) runners.set(surface.id, (runner = new EffectRunner()));
        runner.draw(pctx, effectFor(surface, s.scene), {
          ...tick, ...audio, beat: Math.max(audio.beat, tick.burst), vortex: s.vortex, index: surface.index,
          room: createRoom(surfaces, surface, { w: canvas.width, h: canvas.height }, { w: part.width, h: part.height }, true),
        }, now);
        ctx.save();
        if (surface.kind === 'spot') {
          ctx.beginPath();
          ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
          ctx.clip();
        }
        ctx.drawImage(part, b.x, b.y, b.w, b.h);
        ctx.restore();
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); observer.disconnect(); };
  }, [fps]);

  return <canvas ref={ref} className="preview" width={width} height={Math.round((width * 9) / 16)} aria-hidden />;
}
