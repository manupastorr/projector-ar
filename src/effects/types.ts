import type { AudioFrame } from '../../shared/model';
import type { Room } from './room';

export interface Frame extends AudioFrame {
  /** Show time in seconds; stands still while paused. */
  t: number;
  dt: number;
  /** 1 right after "Trigger Splash", fading over about a second. */
  burst: number;
  splashId: number;
  /** Show seconds since the last splash; Infinity before the first. */
  sinceSplash: number;
  vortex: boolean;
  /** Surface position in its set. */
  index: number;
  room: Room;
}
/** Paints one frame onto a canvas that is already filled with black. */
export type Effect = (ctx: CanvasRenderingContext2D, w: number, h: number, f: Frame) => void;
/** Creates an effect with its own private animation state. */
export type EffectFactory = () => Effect;
