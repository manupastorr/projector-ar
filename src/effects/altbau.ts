import { TAU, clamp01, createField, glow, mix, neon, palette, line, rgba, ring, roundRect, seeded, smooth, type RGB } from './draw';
import type { EffectFactory } from './types';

const GOLD: RGB = [255, 190, 95];
const BRASS: RGB = [225, 155, 70];
const TERRACOTTA: RGB = [235, 95, 50];
const EMBER: RGB = [255, 120, 40];
const INDIGO: RGB = [75, 70, 210];

/** Candle-like flicker around 1, built from slow and quick sines. */
const candle = (t: number, seed: number) =>
  0.86 + 0.08 * Math.sin(t * 1.3 + seed) + 0.04 * Math.sin(t * 3.7 + seed * 2.3) + 0.03 * Math.sin(t * 8.3 + seed * 5.1);

export const altbauWall: EffectFactory = () => {
  const rnd = seeded(21);
  const embers = Array.from({ length: 46 }, () => ({ x: rnd(), y: rnd(), v: 0.018 + rnd() * 0.04, s: rnd(), p: rnd() * TAU }));
  return (ctx, w, h, f) => {
    const washes: [number, number, number, number, RGB, number][] = [
      [0.2, 1.02, 0.45, 0.55, TERRACOTTA, 0.42], [0.75, 1.05, 0.5, 0.5, EMBER, 0.34],
      [0.5, -0.05, 0.55, 0.45, INDIGO, 0.34], [0.95, 0.2, 0.32, 0.55, [130, 45, 120], 0.24],
    ];
    washes.forEach(([x, y, rx, ry, c, a], i) => {
      const sway = Math.sin(f.t * 0.17 + i * 1.9);
      glow(ctx, (x + sway * 0.07) * w, y * h, rx * w, c, a * (0.8 + 0.25 * Math.sin(f.t * 0.33 + i * 2)) + f.bass * 0.05 + f.burst * 0.25, ry * h);
    });

    // Running-bond brickwork: every second row moves half a brick.
    const rows = 13, bh = h / rows, bw = bh * 2.6;
    const cols = Math.ceil(w / bw) + 1;
    const energy = (x: number, y: number) => {
      const nx = x / h, ny = y / h;
      const sweep = 0.5 + 0.5 * Math.sin(nx * 2.4 + ny * 3.1 - f.t * 0.7);
      const rings = 0.5 + 0.5 * Math.sin(Math.hypot(nx - w / h / 2, ny - 0.55) * 9 - f.t * 1.1);
      return 0.1 + 0.55 * sweep ** 3 + 0.4 * rings ** 4 + f.mid * 0.08 + f.burst * 0.4;
    };
    // Lines share a few brightness steps, so the whole wall takes a handful of strokes.
    const levels = 8;
    const buckets = Array.from({ length: levels }, () => new Path2D());
    const segment = (x0: number, y0: number, x1: number, y1: number) => {
      const e = clamp01(energy((x0 + x1) / 2, (y0 + y1) / 2));
      const b = buckets[Math.min(levels - 1, Math.floor(e * levels))];
      b.moveTo(x0, y0);
      b.lineTo(x1, y1);
    };
    for (let r = 0; r < rows; r++) {
      const y = r * bh, off = r % 2 ? -bw / 2 : 0;
      for (let c = 0; c <= cols; c++) {
        const x = c * bw + off, m = bh * 0.07;
        const e = energy(x + bw / 2, y + bh / 2);
        const pick = Math.sin(r * 12.9898 + c * 78.233) * 43758.5453;
        if (pick - Math.floor(pick) > 0.8) {
          ctx.fillStyle = rgba(mix(TERRACOTTA, GOLD, e * 0.5), e * 0.3);
          ctx.fillRect(x + m, y + m, bw - m * 2, bh - m * 2);
        }
        if (r) { segment(x + m, y, x + bw / 2, y); segment(x + bw / 2, y, x + bw - m, y); }
        segment(x, y + m, x, y + bh - m);
      }
    }
    buckets.forEach((b, i) => {
      const e = (i + 0.7) / levels;
      neon(ctx, b, mix(BRASS, [255, 215, 145], e), h * 0.0022, e, 0.25);
    });

    for (let i = 0; i < 6; i++) {
      const q = (f.t * 0.05 + i / 6) % 1;
      const a = Math.sin(q * Math.PI) * (0.4 + f.beat * 0.1);
      const cx = w / 2, cy = h * 0.55, r = q * h * 0.95;
      const color = palette([GOLD, TERRACOTTA, INDIGO], i * 0.5 + f.t * 0.05);
      const diamond = line([[cx, cy - r], [cx + r * 1.25, cy], [cx, cy + r], [cx - r * 1.25, cy]]);
      diamond.closePath();
      neon(ctx, diamond, color, h * 0.003, a, 0.4);
    }
    for (const e of embers) {
      const y = (((e.y - f.t * e.v) % 1) + 1) % 1;
      const x = e.x + Math.sin(f.t * 0.5 + e.p) * 0.015;
      const a = smooth(0, 0.35, y) * (0.5 + 0.5 * Math.sin(f.t * 2 + e.p)) * (0.7 + f.treble * 0.3);
      glow(ctx, x * w, y * h, h * (0.008 + 0.014 * e.s), EMBER, a);
      ctx.fillStyle = rgba([255, 220, 150], a);
      ctx.beginPath();
      ctx.arc(x * w, y * h, h * (0.0012 + 0.002 * e.s), 0, TAU);
      ctx.fill();
    }
  };
};

export const altbauDrawer: EffectFactory = () => (ctx, w, h, f) => {
  const u = Math.min(w, h);
  const c = candle(f.t, f.index * 1.7) * (0.86 + 0.14 * Math.sin(f.t * 0.8 + f.index)) + f.bass * 0.06 + f.burst * 0.3;
  const m = u * 0.09, inner = u * 0.16;
  glow(ctx, w / 2, h * 1.05, w * 0.45, EMBER, 0.24 * c, h * 0.55);
  neon(ctx, roundRect(m, m, w - m * 2, h - m * 2, u * 0.03), GOLD, u * 0.009, 0.8 * c, 0.4);
  neon(ctx, roundRect(inner, inner, w - inner * 2, h - inner * 2, u * 0.015), BRASS, u * 0.005, 0.5 * c, 0.2);
  const len = u * 0.13;
  for (const [x, y, sx, sy] of [[inner, inner, 1, 1], [w - inner, inner, -1, 1], [w - inner, h - inner, -1, -1], [inner, h - inner, 1, -1]]) {
    neon(ctx, line([[x + sx * len, y + sy * u * 0.05], [x + sx * u * 0.05, y + sy * u * 0.05], [x + sx * u * 0.05, y + sy * len]]), GOLD, u * 0.006, 0.6 * c, 0.2);
  }
  neon(ctx, ring(w / 2, h / 2, u * 0.045), GOLD, u * 0.007, 0.8 * c, 0.4);
  glow(ctx, w / 2, h / 2, u * 0.22, GOLD, 0.45 * c);
};

export const altbauFurniture: EffectFactory = () => {
  const ribbons: [RGB, number, number][] = [[TERRACOTTA, 0.24, 0.9], [EMBER, 0.42, 1.25], [INDIGO, 0.62, 0.75], [[190, 60, 130], 0.8, 1.05]];
  let t = 0, lift = 0;
  const field = createField(88, 72, (u, v, out) => {
    let r = 0, g = 0, b = 0;
    ribbons.forEach(([c, y, speed], i) => {
      const mid = y + 0.13 * Math.sin(u * 4.2 + t * speed + i * 2) + 0.05 * Math.sin(u * 9.5 - t * speed * 1.4 + i);
      const d = v - mid;
      // Sharp lower edge and a long soft tail upward, like real aurora.
      const a = Math.exp(-(d > 0 ? d * d * 900 : d * d * 70)) * (0.62 + 0.38 * Math.sin(u * 7 - t * 0.9 + i * 3)) * lift;
      r += c[0] * a;
      g += c[1] * a;
      b += c[2] * a;
    });
    out[0] = r; out[1] = g; out[2] = b;
  });
  return (ctx, w, h, f) => {
    t = f.t * 0.45;
    lift = 0.85 + f.mid * 0.2 + f.burst * 0.4;
    field(ctx, w, h);
  };
};

export const altbauSpotlight: EffectFactory = () => (ctx, w, h, f) => {
  const cx = w / 2, cy = h / 2, c = candle(f.t * 0.6, f.index * 3) + f.burst * 0.15;
  glow(ctx, cx, cy, cx * 1.35, [255, 150, 70], 0.85 * c, cy * 1.35);
  glow(ctx, cx, cy, cx * 0.9, [255, 205, 140], 0.6 * c, cy * 0.9);
};
