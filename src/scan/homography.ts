import type { Point } from '../../shared/model';
import { solveHomography, type Quad } from '../projector/geometry';

/** Row-major 3x3 matrix. */
export type Mat3 = readonly number[];

const full = (m: number[]): Mat3 => [...m, 1];
export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}
const multiply = (p: Mat3, q: Mat3): Mat3 =>
  Array.from({ length: 9 }, (_, n) => {
    const r = Math.floor(n / 3), c = n % 3;
    return p[r * 3] * q[c] + p[r * 3 + 1] * q[c + 3] + p[r * 3 + 2] * q[c + 6];
  });

export function project(m: Mat3, p: Point): Point {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w };
}

/** Homography taking four points onto four others; null when either set is folded or flat. Use pixel-sized units. */
export function fromPoints(from: Quad, to: Quad): Mat3 | null {
  const a = solveHomography(1, 1, from), b = solveHomography(1, 1, to);
  if (!a || !b) return null;
  const m = multiply(full(b), invert(full(a)));
  // One sign for the whole marker area keeps later "in front of the camera" checks simple.
  const w = m[6] * from[0].x + m[7] * from[0].y + m[8];
  return m.map((v) => v / w);
}
/** False for points beyond the horizon, where the mapping makes no sense. */
export const inFront = (m: Mat3, p: Point) => m[6] * p.x + m[7] * p.y + m[8] > 0.05;
