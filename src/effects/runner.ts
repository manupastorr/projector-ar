import type { EffectId } from '../../shared/model';
import { smooth } from './draw';
import { EFFECTS } from './index';
import type { Effect, Frame } from './types';

export const CROSSFADE_MS = 600;

function paint(ctx: CanvasRenderingContext2D, effect: Effect, f: Frame) {
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  effect(ctx, width, height, f);
  ctx.restore();
}

/** Plays one surface's effect and crossfades whenever the effect changes. */
export class EffectRunner {
  private id: EffectId | null = null;
  private effect: Effect = () => {};
  /** Still-running outgoing effect; null when the fade starts from a frozen picture. */
  private outgoing: Effect | null = null;
  private old: CanvasRenderingContext2D | null = null;
  private fadeStart = 0;

  draw(ctx: CanvasRenderingContext2D, id: EffectId, f: Frame, now: number) {
    if (id !== this.id) {
      if (this.id !== null) {
        const canvas = document.createElement('canvas');
        canvas.width = ctx.canvas.width;
        canvas.height = ctx.canvas.height;
        const interrupted = this.old !== null;
        this.old = canvas.getContext('2d')!;
        // Changing again mid-fade: continue from exactly what is on the wall now.
        if (interrupted) this.old.drawImage(ctx.canvas, 0, 0);
        this.outgoing = interrupted ? null : this.effect;
        this.fadeStart = now;
      }
      this.id = id;
      this.effect = EFFECTS[id]();
    }
    paint(ctx, this.effect, f);
    if (!this.old) return;
    const p = (now - this.fadeStart) / CROSSFADE_MS;
    if (p >= 1) {
      this.old = this.outgoing = null;
      return;
    }
    if (this.outgoing) paint(this.old, this.outgoing, f);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1 - smooth(0, 1, p);
    ctx.drawImage(this.old.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }
}

/** Shared clock: turns studio settings and audio into the values effects read. */
export class ShowClock {
  t = 0;
  private burst = 0;
  private lastSplash: number | null = null;
  private splashAt = -Infinity;

  get sinceSplash() { return this.t - this.splashAt; }

  tick(dt: number, playing: boolean, splashId: number) {
    // The count starts at 0 again when the server restarts; only a rise is a splash.
    if (this.lastSplash !== null && splashId > this.lastSplash) {
      this.burst = 1;
      this.splashAt = this.t;
    }
    this.lastSplash = splashId;
    const step = playing ? dt : 0;
    this.t += step;
    this.burst = this.burst < 0.01 ? 0 : this.burst * Math.exp(-step * 3.2);
    return { t: this.t, dt: step, burst: this.burst, splashId, sinceSplash: this.sinceSplash };
  }
}
