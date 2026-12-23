import type { Point, Surface } from '../../shared/model';
import { quadPixels, solveHomography, surfaceBounds, type Size } from '../projector/geometry';
import { invert, project, type Mat3 } from '../scan/homography';

/** What an effect knows about the rest of the room. All positions are stage pixels. */
export interface Room {
  stage: Size;
  surfaces: Surface[];
  self: Surface;
  /** Stage pixels to pixels of the canvas being painted. */
  toCanvas: Mat3;
}

/** `boxed` is for small previews, which show every surface as its plain bounding box. */
export function createRoom(surfaces: Surface[], self: Surface, stage: Size, canvas: Size, boxed = false): Room {
  const b = surfaceBounds(self, stage);
  const flat = !boxed && self.kind === 'quad' ? solveHomography(canvas.w, canvas.h, quadPixels(self, stage)) : null;
  const toCanvas = flat
    ? invert([...flat, 1])
    : [canvas.w / b.w, 0, (-b.x * canvas.w) / b.w, 0, canvas.h / b.h, (-b.y * canvas.h) / b.h, 0, 0, 1];
  return { stage, surfaces, self, toCanvas };
}

/** Stage position of a spot on a surface; u and v run 0..1 from its top-left. */
export function pointOn(s: Surface, stage: Size, u: number, v: number): Point {
  const flat = s.kind === 'quad' ? solveHomography(1, 1, quadPixels(s, stage)) : null;
  if (flat) return project([...flat, 1], { x: u, y: v });
  const b = surfaceBounds(s, stage);
  return { x: b.x + b.w * u, y: b.y + b.h * v };
}

/** Runs `draw` with the origin at a stage position and one unit per stage pixel, matching the surface's warp there. */
export function atStage(ctx: CanvasRenderingContext2D, room: Room, p: Point, draw: () => void) {
  const m = room.toCanvas;
  if (m[6] * p.x + m[7] * p.y + m[8] <= 0) return;
  const o = project(m, p), x = project(m, { x: p.x + 1, y: p.y }), y = project(m, { x: p.x, y: p.y + 1 });
  ctx.save();
  ctx.transform(x.x - o.x, x.y - o.y, y.x - o.x, y.y - o.y, o.x, o.y);
  draw();
  ctx.restore();
}

/** What the pair does while it rests somewhere. */
export type Act = 'mate' | 'dance' | 'kiss';
export interface Stop { id: string; at: Point; act: Act }
/** Seconds the pair spends at each object, hop included. */
export const STOP_SECONDS = 9;
const HOP = 0.24;
/** The light runs ahead, so an object wakes up before the pair arrives. */
export const LIGHT_LEAD = 3.2;
const ACTS = { wall: 'mate', drawer: 'dance', furniture: 'kiss', spotlight: 'dance' } as const;
/** On a wall of its own the pair strolls inside the picture: by the house, in the hammock, on the open grass. */
const STROLL = [[0.37, 0.9, 'mate'], [0.65, 0.835, 'kiss'], [0.86, 0.9, 'dance']] as const;
const ORDER = { wall: 0, drawer: 1, furniture: 2, spotlight: 3 } as const;

/** The walk through the room: wall, drawers from top to bottom, furniture, lamps, and back. */
export function stopsOf({ surfaces, stage }: Pick<Room, 'surfaces' | 'stage'>): Stop[] {
  const shown = surfaces.filter((s) => s.visible);
  if (shown.length === 1 && shown[0].role === 'wall') {
    return STROLL.map(([u, v, act]) => ({ id: shown[0].id, at: pointOn(shown[0], stage, u, v), act }));
  }
  return shown.sort((a, b) => ORDER[a.role] - ORDER[b.role] || a.index - b.index)
    .map((s) => {
      const [u, v] = { wall: [0.5, 0.86], drawer: [0.75, 0.8], furniture: [0.5, 0.62], spotlight: [0.5, 0.72] }[s.role];
      return { id: s.id, at: pointOn(s, stage, u, v), act: ACTS[s.role] };
    });
}

/** Position on the walk at a time, how far through a hop (0 while resting), and how far through the rest. */
export function walkAt(stops: Stop[], t: number, stage: Size): { at: Point; hop: number; stop: string; act: Act; rest: number } {
  const n = stops.length, k = (((t / STOP_SECONDS) % n) + n) % n;
  const i = Math.floor(k), here = stops[i], next = stops[(i + 1) % n];
  const hop = n > 1 ? Math.max(0, (k - i - (1 - HOP)) / HOP) : 0;
  const e = hop * hop * (3 - 2 * hop);
  return {
    at: {
      x: here.at.x + (next.at.x - here.at.x) * e,
      y: here.at.y + (next.at.y - here.at.y) * e - Math.sin(hop * Math.PI) * stage.h * 0.09,
    },
    hop, stop: here.id, act: here.act, rest: Math.min(1, (k - i) / (1 - HOP)),
  };
}

/** 0..1: how awake an object is. Rises as the light lands, fades after it moves on. */
export function warmthOf(stops: Stop[], id: string, t: number): number {
  const i = stops.findIndex((s) => s.id === id), n = stops.length;
  if (i < 0) return 0;
  if (stops.every((s) => s.id === id)) return 1;
  const loop = n * STOP_SECONDS;
  // Seconds since the light left the previous object for this one.
  const since = (((t + LIGHT_LEAD - i * STOP_SECONDS + HOP * STOP_SECONDS) % loop) + loop) % loop;
  const ease = (a: number, b: number, v: number) => { const q = Math.min(1, Math.max(0, (v - a) / (b - a))); return q * q * (3 - 2 * q); };
  const stay = STOP_SECONDS + LIGHT_LEAD;
  return ease(1, 3, since) * (1 - ease(stay, stay + 3.5, since));
}
