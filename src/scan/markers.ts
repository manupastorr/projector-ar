import type { Point } from '../../shared/model';
import { MARKER_DOTS } from '../../shared/scan';
import { fromPoints, project } from './homography';
import { findBlobs, fitQuad, lineCrossing, orderCorners, outline, polygonArea, toGray, type Photo } from './raster';

const inside = (p: Point, q: readonly Point[]) => {
  const turns = q.map((a, i) => { const b = q[(i + 1) % q.length]; return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); });
  return turns.every((t) => t > 0) || turns.every((t) => t < 0);
};

/**
 * Puts four marker points into marker order (clockwise from top-left), whatever order they were tapped in.
 * `sure[i]` means the dots of point i were read from the photo, so it really is marker i. Those decide how
 * the photo is turned; without any, the photo counts as upright.
 */
export function arrangeMarkers(points: readonly Point[], sure: readonly boolean[]): Point[] {
  const clockwise = orderCorners(points);
  const turns = (list: Point[]) => list.map((_, i) => [...list.slice(i), ...list.slice(0, i)]);
  // Mirrored orders (rear projection) come last, so they only win when the dots prove them.
  const orders = [...turns(clockwise), ...turns([...clockwise].reverse())];
  const agree = (order: Point[]) => order.filter((p, i) => sure[i] && p === points[i]).length;
  return orders.reduce((best, order) => (agree(order) > agree(best) ? order : best));
}

/** Checks that the dots sit where marker `n` has them, in any of the four rotations. */
function matchesPattern(n: number, dots: Point[], quad: readonly [Point, Point, Point, Point]): boolean {
  const flat = fromPoints(quad, [{ x: -50, y: -50 }, { x: 50, y: -50 }, { x: 50, y: 50 }, { x: -50, y: 50 }]);
  if (!flat) return false;
  const seen = dots.map((d) => project(flat, d));
  return [0, 1, 2, 3].some((turns) => MARKER_DOTS[n].every((dot) => {
    let [x, y] = dot;
    for (let i = 0; i < turns; i++) [x, y] = [-y, x];
    return seen.some((s) => Math.hypot(s.x - x * 100, s.y - y * 100) < 7);
  }));
}

/** Bright-pixel masks, from most to least likely to work. Rooms and cameras differ too much for one rule. */
function* masks(gray: Uint8Array, w: number, h: number) {
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
    }
  }
  const mask = new Uint8Array(w * h);
  const side = Math.max(w, h);
  for (const [share, gain] of [[14, 1.12], [28, 1.12], [8, 1.12], [18, 1.35], [45, 1.1]]) {
    const r = Math.round(side / share);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const total = sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0];
        mask[y * w + x] = gray[y * w + x] > (total / ((y1 - y0) * (x1 - x0))) * gain + 6 ? 1 : 0;
      }
    }
    yield mask;
  }
  // Over-exposed photos: only a high fixed level still separates the dots from the frame.
  for (const level of [128, 180, 220, 245]) {
    for (let i = 0; i < mask.length; i++) mask[i] = gray[i] > level ? 1 : 0;
    yield mask;
  }
}

/**
 * Finds the projected markers. Entry n is the centre of the marker with n+1 dots, or null.
 * The centre is where the diagonals cross, which stays exact under any viewing angle.
 */
export function detectMarkers(photo: Photo): (Point | null)[] {
  const { width: w, height: h } = photo;
  const gray = toGray(photo);
  const found: ({ center: Point; quality: number } | null)[] = [null, null, null, null];
  const minSide = Math.max(14, Math.max(w, h) / 90);
  for (const mask of masks(gray, w, h)) {
    const { labels, blobs } = findBlobs(mask, w, h, 4);
    for (const b of blobs) {
      const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
      if (Math.min(bw, bh) < minSide || Math.max(bw, bh) > Math.max(w, h) / 2 || Math.max(bw, bh) > 3.5 * Math.min(bw, bh)) continue;
      if (b.area > bw * bh * 0.75) continue;
      const { points } = outline(labels, w, b);
      const quad = fitQuad(points);
      if (!quad) continue;
      const area = polygonArea(quad);
      const frame = b.area / area;
      if (frame < 0.28 || frame > 0.72 || area > bw * bh * 1.1) continue;
      const dots = blobs.filter((d) => d !== b && d.x0 > b.x0 && d.x1 < b.x1 && d.y0 > b.y0 && d.y1 < b.y1
        && d.area > area * 0.008 && d.area < area * 0.075
        && inside({ x: (d.x0 + d.x1 + 1) / 2, y: (d.y0 + d.y1 + 1) / 2 }, quad));
      if (dots.length < 1 || dots.length > 4) continue;
      const areas = dots.map((d) => d.area);
      if (Math.max(...areas) > Math.min(...areas) * 2.6) continue;
      const center = lineCrossing(quad[0], quad[2], quad[1], quad[3]);
      if (!center) continue;
      if (!matchesPattern(dots.length - 1, dots.map((d) => ({ x: (d.x0 + d.x1 + 1) / 2, y: (d.y0 + d.y1 + 1) / 2 })), quad)) continue;
      const quality = -Math.abs(frame - 0.51) - Math.abs(areas.reduce((s, a) => s + a, 0) / dots.length / area - 0.028) * 8;
      const n = dots.length - 1, old = found[n];
      if (!old || quality > old.quality) found[n] = { center, quality };
    }
    if (found.every(Boolean)) break;
  }
  return found.map((f) => f?.center ?? null);
}
