import type { Point } from '../../shared/model';
import { MARKER_CENTERS, MARKER_SIZE } from '../../shared/scan';
import type { Size } from '../projector/geometry';
import { inFront, project, type Mat3 } from './homography';
import { findBlobs, fitQuad, hull, orderCorners, outline, polygonArea, shrink, type Photo } from './raster';

/** A likely object, in stage pixels. */
export type Shape =
  | { kind: 'quad'; corners: [Point, Point, Point, Point] }
  | { kind: 'spot'; center: Point; rx: number; ry: number };
export type Candidate = Shape & { score: number; area: number; box: { x0: number; y0: number; x1: number; y1: number } };

/** Strongest colour change around each pixel, 0..255. */
function edges(p: Photo): Uint8Array {
  const { width: w, height: h, data } = p;
  const out = new Uint8Array(w * h);
  const soft = new Float32Array(w * h);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const l = x ? -4 : 0, r = x < w - 1 ? 4 : 0, u = y ? -w * 4 : 0, d = y < h - 1 ? w * 4 : 0, i = (y * w + x) * 4 + c;
        soft[y * w + x] = (4 * data[i] + 2 * (data[i + l] + data[i + r] + data[i + u] + data[i + d])
          + data[i + l + u] + data[i + r + u] + data[i + l + d] + data[i + r + d]) / 16;
      }
    }
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const g = Math.hypot(soft[i + 1] - soft[i - 1], soft[i + w] - soft[i - w]);
        if (g > out[i]) out[i] = Math.min(255, g);
      }
    }
  }
  return out;
}

/** Best axis-aligned ellipse, and how far the edge strays from it (0 is perfect). */
function fitEllipse(edge: Point[]): { center: Point; rx: number; ry: number; error: number } {
  const xs = edge.map((p) => p.x), ys = edge.map((p) => p.y);
  // A few stray pixels must not stretch the ellipse, so the extremes are ignored.
  const range = (v: number[]) => { v.sort((a, b) => a - b); return [v[Math.floor(v.length * 0.01)], v[Math.ceil(v.length * 0.99) - 1]]; };
  const [x0, x1] = range(xs), [y0, y1] = range(ys);
  const center = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
  const error = edge.reduce((s, p) => s + Math.abs(Math.hypot((p.x - center.x) / rx, (p.y - center.y) / ry) - 1), 0) / edge.length;
  return { center, rx, ry, error };
}

const overlap = (a: Candidate['box'], b: Candidate['box']) => {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return 0;
  const area = (q: Candidate['box']) => (q.x1 - q.x0) * (q.y1 - q.y0);
  return (w * h) / (area(a) + area(b) - w * h);
};

/**
 * Looks for areas closed in by an edge and fits a four-corner shape or an ellipse to each.
 * `toStage` maps photo pixels to stage pixels. Best candidates come first.
 */
export function findObjects(photo: Photo, toStage: Mat3, stage: Size): Candidate[] {
  const small = shrink(photo, 800);
  const { width: w, height: h } = small, k = photo.width / w;
  const strength = edges(small);
  const all: Candidate[] = [];
  const markerPx = MARKER_SIZE * Math.min(stage.w, stage.h);
  const mask = new Uint8Array(w * h);

  for (const [level, limit] of [6, 10, 16, 26, 42].entries()) {
    for (const grow of [0, 1]) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          let open = strength[i] <= limit;
          // A thicker barrier closes small gaps in a faint edge.
          if (open && grow && x && y && x < w - 1 && y < h - 1) {
            open = strength[i - 1] <= limit && strength[i + 1] <= limit && strength[i - w] <= limit && strength[i + w] <= limit;
          }
          mask[i] = open ? 1 : 0;
        }
      }
      const { labels, blobs } = findBlobs(mask, w, h, w * h * 0.0008);
      for (const b of blobs) {
        // Areas cut off by the photo border have no complete outline.
        if (b.x0 <= 1 || b.y0 <= 1 || b.x1 >= w - 2 || b.y1 >= h - 2) continue;
        const { points, filled } = outline(labels, w, b);
        const flat = hull(points), hullArea = polygonArea(flat);
        if (filled / hullArea < 0.8) continue;
        // The area stops short of the real edge by about the width of the barrier.
        const cx = (b.x0 + b.x1 + 1) / 2, cy = (b.y0 + b.y1 + 1) / 2, inset = 1.4 + grow;
        const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
        const real = points.map((p) => ({ x: (cx + (p.x - cx) * (1 + (2 * inset) / bw)) * k, y: (cy + (p.y - cy) * (1 + (2 * inset) / bh)) * k }));
        if (!real.every((p) => inFront(toStage, p))) continue;
        const edge = real.map((p) => project(toStage, p));
        const area = polygonArea(hull(edge)) * (filled / hullArea);
        const share = area / (stage.w * stage.h);
        if (share < 0.002 || share > 0.6) continue;
        const e = fitEllipse(edge);
        if (e.center.x < 0 || e.center.y < 0 || e.center.x > stage.w || e.center.y > stage.h) continue;
        // Skip the projected markers themselves.
        if (Math.max(e.rx, e.ry) < markerPx * 0.8 && MARKER_CENTERS.some((m) =>
          Math.max(Math.abs(m.x * stage.w - e.center.x), Math.abs(m.y * stage.h - e.center.y)) < markerPx * 0.7)) continue;
        const box = { x0: e.center.x - e.rx, x1: e.center.x + e.rx, y0: e.center.y - e.ry, y1: e.center.y + e.ry };
        const quad = fitQuad(edge);
        const quadScore = quad ? Math.min(area / polygonArea(quad), polygonArea(quad) / area) : 0;
        const roundScore = 1 - e.error * 3;
        // A shape that still closes at a high limit has a clear, strong edge.
        const clear = level * 0.012;
        if (quad && quadScore >= roundScore) {
          const [p, q, r, s] = orderCorners(quad);
          all.push({ kind: 'quad', corners: [p, q, r, s], score: quadScore + clear, area: share, box });
        } else {
          all.push({ kind: 'spot', center: e.center, rx: e.rx, ry: e.ry, score: roundScore + clear, area: share, box });
        }
      }
    }
  }
  all.sort((a, b) => b.score - a.score);
  return all.filter((c, i) => !all.slice(0, i).some((better) => overlap(better.box, c.box) > 0.75));
}

/** The few to offer without being asked. */
export const topSuggestions = (all: Candidate[]) =>
  all.filter((c) => c.score > 0.9 && c.area > 0.005 && c.area < 0.45).slice(0, 10);

const contains = (c: Candidate, p: Point) => {
  if (c.kind === 'spot') return Math.hypot((p.x - c.center.x) / c.rx, (p.y - c.center.y) / c.ry) <= 1;
  return c.corners.every((a, i) => { const b = c.corners[(i + 1) % 4]; return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= 0; });
};
/** Candidates under a tap: clear shapes first, small before large, then the doubtful ones. */
export const objectsAt = (all: Candidate[], p: Point) =>
  all.filter((c) => c.score > 0.7 && contains(c, p))
    .sort((a, b) => Number(b.score > 0.88) - Number(a.score > 0.88) || a.area - b.area);
