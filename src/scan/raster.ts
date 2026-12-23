import type { Point } from '../../shared/model';

/** Pixels as given by canvas `getImageData`. */
export interface Photo { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

export function toGray({ width, height, data }: Photo): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  return out;
}

/** Shrinks by averaging, which also removes camera noise. Never enlarges. */
export function shrink(photo: Photo, maxSide: number): Photo {
  const k = Math.max(1, Math.max(photo.width, photo.height) / maxSide);
  const width = Math.round(photo.width / k), height = Math.round(photo.height / k);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * photo.height) / height), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * photo.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * photo.width) / width), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * photo.width) / width));
      let r = 0, g = 0, b = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0, i = (yy * photo.width + x0) * 4; xx < x1; xx++, i += 4) { r += photo.data[i]; g += photo.data[i + 1]; b += photo.data[i + 2]; }
      }
      const n = (y1 - y0) * (x1 - x0), o = (y * width + x) * 4;
      data[o] = r / n; data[o + 1] = g / n; data[o + 2] = b / n; data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

export interface Blob { id: number; area: number; x0: number; y0: number; x1: number; y1: number }
/** Groups touching "on" pixels. Labels start at 1. */
export function findBlobs(mask: Uint8Array, w: number, h: number, minArea: number): { labels: Int32Array; blobs: Blob[] } {
  const labels = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  const blobs: Blob[] = [];
  let id = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    id++;
    let top = 0, area = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[top++] = start;
    labels[start] = id;
    while (top) {
      const i = stack[--top], x = i % w, y = (i - x) / w;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && mask[i - 1] && !labels[i - 1]) { labels[i - 1] = id; stack[top++] = i - 1; }
      if (x < w - 1 && mask[i + 1] && !labels[i + 1]) { labels[i + 1] = id; stack[top++] = i + 1; }
      if (y > 0 && mask[i - w] && !labels[i - w]) { labels[i - w] = id; stack[top++] = i - w; }
      if (y < h - 1 && mask[i + w] && !labels[i + w]) { labels[i + w] = id; stack[top++] = i + w; }
    }
    if (area >= minArea) blobs.push({ id, area, x0, y0, x1, y1 });
  }
  return { labels, blobs };
}

/** Outer edge points of a blob, plus its area with inner holes filled in. Points sit on pixel borders. */
export function outline(labels: Int32Array, w: number, b: Blob): { points: Point[]; filled: number } {
  const points: Point[] = [];
  let rows = 0, cols = 0;
  for (let y = b.y0; y <= b.y1; y++) {
    let l = b.x0, r = b.x1;
    while (l <= r && labels[y * w + l] !== b.id) l++;
    while (r >= l && labels[y * w + r] !== b.id) r--;
    if (l > r) continue;
    rows += r - l + 1;
    points.push({ x: l, y: y + 0.5 }, { x: r + 1, y: y + 0.5 });
  }
  for (let x = b.x0; x <= b.x1; x++) {
    let t = b.y0, d = b.y1;
    while (t <= d && labels[t * w + x] !== b.id) t++;
    while (d >= t && labels[d * w + x] !== b.id) d--;
    if (t > d) continue;
    cols += d - t + 1;
    points.push({ x: x + 0.5, y: t }, { x: x + 0.5, y: d + 1 });
  }
  return { points, filled: Math.min(rows, cols) };
}

const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
/** Convex hull, clockwise on screen. */
export function hull(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const q of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], q) <= 1e-9) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}
export const polygonArea = (p: readonly Point[]) =>
  Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;

export function lineCrossing(a: Point, b: Point, c: Point, d: Point): Point | null {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9 * Math.hypot(rx, ry) * Math.hypot(sx, sy) || den === 0) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  return { x: a.x + t * rx, y: a.y + t * ry };
}

/** Starts top-left and runs clockwise, however the points came in. */
export function orderCorners(points: readonly Point[]): Point[] {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length, cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const p = [...points].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  const first = p.reduce((best, q, i) => (q.x + q.y < p[best].x + p[best].y ? i : best), 0);
  return [...p.slice(first), ...p.slice(0, first)];
}

/** Fits four straight sides around a set of edge points. */
export function fitQuad(edge: Point[]): [Point, Point, Point, Point] | null {
  let poly = hull(edge);
  if (poly.length < 4) return null;
  const size = Math.sqrt(polygonArea(poly));
  // Remove sides one by one, each time the one whose removal adds the least area.
  while (poly.length > 4) {
    let best = -1, bestCost = Infinity, bestPoint: Point | null = null;
    for (let i = 0; i < poly.length; i++) {
      const n = poly.length, a = poly[(i + n - 1) % n], b = poly[i], c = poly[(i + 1) % n], d = poly[(i + 2) % n];
      const x = lineCrossing(a, b, d, c);
      // The neighbours must meet outside, beyond the removed side.
      if (!x || cross(b, c, x) >= 0) continue;
      const cost = polygonArea([b, x, c]);
      if (cost < bestCost) { best = i; bestCost = cost; bestPoint = x; }
    }
    if (best < 0 || !bestPoint || bestCost > size * size) return null;
    const next = (best + 1) % poly.length, point = bestPoint;
    poly = poly.map((p, i) => (i === best ? point : p)).filter((_, i) => i !== next);
  }
  // Refit every side through the points along its middle; corners are often rounded or noisy.
  const sides = poly.map((a, i) => {
    const b = poly[(i + 1) % 4], len = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    let near = edge.filter((p) => {
      const t = ((p.x - a.x) * ux + (p.y - a.y) * uy) / len, d = Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux);
      return t > 0.12 && t < 0.88 && d < size * 0.05;
    });
    let line: [Point, Point] = [a, b];
    for (let round = 0; round < 2 && near.length >= 4; round++) {
      const mx = near.reduce((s, p) => s + p.x, 0) / near.length, my = near.reduce((s, p) => s + p.y, 0) / near.length;
      let xx = 0, xy = 0, yy = 0;
      for (const p of near) { xx += (p.x - mx) ** 2; xy += (p.x - mx) * (p.y - my); yy += (p.y - my) ** 2; }
      const angle = Math.atan2(2 * xy, xx - yy) / 2, c = Math.cos(angle), s = Math.sin(angle);
      line = [{ x: mx, y: my }, { x: mx + c, y: my + s }];
      const off = (p: Point) => Math.abs((p.x - mx) * s - (p.y - my) * c);
      const limit = Math.max(0.5, near.map(off).sort((m, n) => m - n)[Math.floor(near.length * 0.6)] * 1.5);
      near = near.filter((p) => off(p) <= limit);
    }
    return line;
  });
  const corners = sides.map((s, i) => lineCrossing(...sides[(i + 3) % 4], ...s));
  const [a, b, c, d] = corners.map((p, i) => (p && Math.hypot(p.x - poly[i].x, p.y - poly[i].y) < size * 0.25 ? p : poly[i]));
  return [a, b, c, d];
}
