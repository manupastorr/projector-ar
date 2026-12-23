import type { Point, QuadSurface, SpotSurface, Surface } from '../../shared/model';

export interface Size { w: number; h: number }
export type Quad = readonly [Point, Point, Point, Point];
/** What is being moved: the whole surface, one quad corner, or a circle handle. */
export type Part = 'all' | 0 | 1 | 2 | 3 | 'rx' | 'ry' | 'size';

const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);

/** True when the corners form a proper outward-bulging shape; only those can be warped. */
export function isConvex(q: Quad): boolean {
  const turns = q.map((_, i) => cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]));
  // Each turn must cover a few square pixels, or the warp becomes numerically useless.
  return turns.every((t) => t > 4) || turns.every((t) => t < -4);
}

/**
 * Exact homography that maps the rectangle (0,0)-(w,h) onto four corners.
 * Returns [a, b, c, d, e, f, g, h] with
 * x' = (ax + by + c) / (gx + hy + 1) and y' = (dx + ey + f) / (gx + hy + 1).
 */
export function solveHomography(w: number, h: number, q: Quad): number[] | null {
  if (!(w > 0 && h > 0) || !isConvex(q)) return null;
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x, dy1 = p1.y - p2.y;
  const dx2 = p3.x - p2.x, dy2 = p3.y - p2.y;
  const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den;
  const k = (dx1 * sy - sx * dy1) / den;
  return [
    (p1.x - p0.x + g * p1.x) / w, (p3.x - p0.x + k * p3.x) / h, p0.x,
    (p1.y - p0.y + g * p1.y) / w, (p3.y - p0.y + k * p3.y) / h, p0.y,
    g / w, k / h,
  ];
}

export function applyHomography(m: number[], x: number, y: number): Point {
  const d = m[6] * x + m[7] * y + 1;
  return { x: (m[0] * x + m[1] * y + m[2]) / d, y: (m[3] * x + m[4] * y + m[5]) / d };
}

/** CSS form of the homography; needs `transform-origin: 0 0`. */
export function toMatrix3d([a, b, c, d, e, f, g, h]: number[]): string {
  return `matrix3d(${[a, d, 0, g, b, e, 0, h, 0, 0, 1, 0, c, f, 0, 1].join(',')})`;
}

export const quadPixels = (s: QuadSurface, v: Size) =>
  s.corners.map((p) => ({ x: p.x * v.w, y: p.y * v.h })) as unknown as Quad;

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Flat size that keeps full detail along the longest edges of the warped shape. */
export function flatSize(s: Surface, v: Size): Size {
  if (s.kind === 'spot') return { w: s.rx * 2 * v.h, h: s.ry * 2 * v.h };
  const [a, b, c, d] = quadPixels(s, v);
  return { w: Math.max(dist(a, b), dist(d, c), 1), h: Math.max(dist(a, d), dist(b, c), 1) };
}

export function surfaceBounds(s: Surface, v: Size) {
  if (s.kind === 'spot') {
    return { x: s.center.x * v.w - s.rx * v.h, y: (s.center.y - s.ry) * v.h, w: s.rx * 2 * v.h, h: s.ry * 2 * v.h };
  }
  const xs = s.corners.map((p) => p.x * v.w), ys = s.corners.map((p) => p.y * v.h);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export const surfaceCenter = (s: Surface, v: Size): Point => {
  const b = surfaceBounds(s, v);
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
};

/** Handle positions in pixels. */
export function handlesOf(s: Surface, v: Size): { part: Part; at: Point }[] {
  if (s.kind === 'quad') return quadPixels(s, v).map((at, i) => ({ part: i as Part, at }));
  const x = s.center.x * v.w, y = s.center.y * v.h, rx = s.rx * v.h, ry = s.ry * v.h;
  return [
    { part: 'all', at: { x, y } },
    { part: 'rx', at: { x: x + rx, y } },
    { part: 'ry', at: { x, y: y + ry } },
    { part: 'size', at: { x: x + rx * Math.SQRT1_2, y: y - ry * Math.SQRT1_2 } },
  ];
}

export const partPosition = (s: Surface, part: Part, v: Size): Point =>
  handlesOf(s, v).find((h) => h.part === part)?.at ?? surfaceCenter(s, v);

const shift = (p: Point, dx: number, dy: number, v: Size): Point => ({ x: p.x + dx / v.w, y: p.y + dy / v.h });
const MIN_RADIUS_PX = 8;

function moveSpot(s: SpotSurface, part: Part, dx: number, dy: number, v: Size): SpotSurface {
  const min = MIN_RADIUS_PX / v.h;
  if (part === 'rx') return { ...s, rx: Math.max(min, s.rx + dx / v.h) };
  if (part === 'ry') return { ...s, ry: Math.max(min, s.ry + dy / v.h) };
  if (part === 'size') {
    // Along the up-right diagonal; keeps the current aspect ratio.
    const grow = ((dx - dy) / Math.SQRT2) / (Math.hypot(s.rx, s.ry) / Math.SQRT2 * v.h);
    const k = Math.max(1 + grow, min / Math.min(s.rx, s.ry));
    return { ...s, rx: s.rx * k, ry: s.ry * k };
  }
  return { ...s, center: shift(s.center, dx, dy, v) };
}

/** Moves a part by pixels. Returns the same object when the result could not be warped. */
export function movePart(s: Surface, part: Part, dx: number, dy: number, v: Size): Surface {
  if (s.kind === 'spot') return moveSpot(s, part, dx, dy, v);
  const corners = s.corners.map((p, i) => (part === 'all' || part === i ? shift(p, dx, dy, v) : p)) as QuadSurface['corners'];
  const next = { ...s, corners };
  return isConvex(quadPixels(next, v)) ? next : s;
}

export const GRID = 40;
/** Pulls a point onto a nearby corner of another surface, else onto the grid. */
export function snapPoint(p: Point, targets: Point[], radius = 9): Point {
  let best: Point | null = null;
  let bestDist = radius;
  for (const t of targets) {
    const d = dist(p, t);
    if (d < bestDist) { best = t; bestDist = d; }
  }
  if (best) return best;
  const axis = (n: number) => {
    const g = Math.round(n / GRID) * GRID;
    return Math.abs(g - n) < 6 ? g : n;
  };
  return { x: axis(p.x), y: axis(p.y) };
}
