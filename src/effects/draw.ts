export type RGB = readonly [number, number, number];
export const TAU = Math.PI * 2;
export const CYAN: RGB = [34, 230, 255];
export const PINK: RGB = [255, 46, 166];
export const YELLOW: RGB = [255, 226, 51];
export const VIOLET: RGB = [150, 80, 255];
export const WHITE: RGB = [255, 255, 255];
export const AMBER: RGB = [255, 160, 50];

export const rgba = (c: RGB, a: number) =>
  `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.min(1, Math.max(0, a)).toFixed(3)})`;
export const mix = (a: RGB, b: RGB, t: number): RGB =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Fully saturated colour for a hue in turns (0..1). */
export const hue = (h: number): RGB => {
  const f = (n: number) => {
    const k = (n + h * 12 + 1200) % 12;
    return 255 * (0.55 - 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
};
/** Picks from a palette at a fractional position, blending and wrapping around. */
export const palette = (colors: readonly RGB[], pos: number): RGB => {
  const n = colors.length;
  const p = ((pos % n) + n) % n;
  const i = Math.floor(p);
  return mix(colors[i], colors[(i + 1) % n], p - i);
};

/** Repeatable random numbers, so a pattern looks the same on every reload. */
export const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const sprites = new Map<string, HTMLCanvasElement>();
function sprite(c: RGB) {
  // Coarse colour steps keep the cache small while hues drift.
  const q = c.map((v) => Math.round(v / 12) * 12);
  const key = q.join();
  let s = sprites.get(key);
  if (!s) {
    s = document.createElement('canvas');
    s.width = s.height = 128;
    const g = s.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (let i = 0; i <= 10; i++) {
      const r = i / 10;
      grad.addColorStop(r, `rgba(${q},${((1 - r) ** 2 * Math.exp(-r * r * 2)).toFixed(4)})`);
    }
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    if (sprites.size > 300) sprites.clear();
    sprites.set(key, s);
  }
  return s;
}
/** Adds a soft round light. */
export function glow(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, color: RGB, alpha: number, ry = rx) {
  if (alpha <= 0.003 || rx <= 0 || ry <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite(color), x - rx, y - ry, rx * 2, ry * 2);
  ctx.restore();
}

type Pass = readonly [width: number, alpha: number];
const PASSES: readonly Pass[] = [[9, 0.05], [5.5, 0.09], [3.2, 0.18], [1.9, 0.32], [1, 0.95]];
/** Many small steps, for tubes so wide that the few above would show as bands. */
export const SOFT_PASSES: readonly Pass[] = [
  ...Array.from({ length: 16 }, (_, i): Pass => [10 - i * 0.55, 0.012 + 0.05 * (i / 15) ** 2]), [1, 0.95],
];
/** Neon tube: wide faint strokes, a bright line and a hot core. Much cheaper than shadowBlur. */
export function neon(ctx: CanvasRenderingContext2D, path: Path2D, color: RGB, width: number, power = 1, core = 0.75, passes = PASSES) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [k, a] of passes) {
    ctx.lineWidth = width * k;
    ctx.strokeStyle = rgba(color, a * power);
    ctx.stroke(path);
  }
  if (core > 0) {
    ctx.lineWidth = width * 0.4;
    ctx.strokeStyle = rgba(WHITE, core * power);
    ctx.stroke(path);
  }
  ctx.restore();
}

export const line = (points: readonly (readonly [number, number])[]) => {
  const p = new Path2D();
  points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  return p;
};
export const ring = (x: number, y: number, rx: number, ry = rx, a = 0, b = TAU) => {
  const p = new Path2D();
  p.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), 0, a, b);
  return p;
};
export const roundRect = (x: number, y: number, w: number, h: number, r: number) => {
  const p = new Path2D();
  p.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.max(0, r));
  return p;
};

/** Point at distance `s` clockwise around a rectangle. */
export function onRect(x: number, y: number, w: number, h: number, s: number): [number, number] {
  const len = 2 * (w + h);
  s = ((s % len) + len) % len;
  if (s < w) return [x + s, y];
  if (s < w + h) return [x + w, y + s - w];
  if (s < 2 * w + h) return [x + w - (s - w - h), y + h];
  return [x, y + h - (s - 2 * w - h)];
}

/** Small per-pixel image stretched smoothly over the surface; for liquid and aurora looks. */
export function createField(cols: number, rows: number, shade: (u: number, v: number, out: [number, number, number]) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const g = canvas.getContext('2d')!;
  const img = g.createImageData(cols, rows);
  const out: [number, number, number] = [0, 0, 0];
  return (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    for (let y = 0, i = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++, i += 4) {
        shade(x / (cols - 1), y / (rows - 1), out);
        img.data[i] = out[0];
        img.data[i + 1] = out[1];
        img.data[i + 2] = out[2];
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, w, h);
    ctx.restore();
  };
}

type Pt = [number, number];
/** Turns "start, then cubic curves" into evenly drawable points. */
export function curve(start: Pt, ...segments: [number, number, number, number, number, number][]): Pt[] {
  const pts: Pt[] = [start];
  let [x0, y0] = start;
  for (const [x1, y1, x2, y2, x3, y3] of segments) {
    for (let i = 1; i <= 24; i++) {
      const t = i / 24, m = 1 - t;
      const a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t;
      pts.push([a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3]);
    }
    [x0, y0] = [x3, y3];
  }
  return pts;
}
