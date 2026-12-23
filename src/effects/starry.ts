import { CYAN, PINK, TAU, VIOLET, WHITE, YELLOW, clamp01, createField, glow, line, mix, neon, onRect, palette, rgba, ring, roundRect, seeded, type RGB } from './draw';
import type { EffectFactory } from './types';

const DROP: RGB = [120, 220, 255];
const FLOOR = 0.92;

export const starryWall: EffectFactory = () => {
  const rnd = seeded(7);
  const tints: RGB[] = [WHITE, [170, 205, 255], [255, 225, 190], [205, 175, 255]];
  const stars = Array.from({ length: 260 }, (_, i) => ({
    x: rnd(), y: rnd(), size: 0.4 + rnd() ** 4 * 1.6, speed: 0.6 + rnd() * 2.4, phase: rnd() * TAU,
    tint: tints[Math.floor(rnd() * tints.length)], flare: i < 14,
  }));
  const nebula: [number, number, number, RGB][] = [
    [0.22, 0.3, 0.42, [70, 50, 190]], [0.52, 0.2, 0.38, [30, 80, 200]], [0.8, 0.38, 0.4, [150, 40, 160]],
    [0.62, 0.62, 0.34, [20, 120, 160]], [0.12, 0.7, 0.3, [90, 30, 130]],
  ];
  type Drop = { x: number; y: number; v: number };
  type Spark = { x: number; y: number; vx: number; vy: number; life: number; max: number; color: RGB; size: number };
  let drops: Drop[] = [];
  let sparks: Spark[] = [];
  let ripples: { x: number; age: number }[] = [];
  let lastSplash: number | null = null;
  let untilNext = 1.2;

  // Positions are in units of the surface height, so gravity looks the same on any shape.
  return (ctx, w, h, f) => {
    const aspect = w / h;
    for (const [x, y, r, c] of nebula) {
      const sway = Math.sin(f.t * 0.13 + x * 9);
      glow(ctx, (x + sway * 0.04) * w, (y + Math.cos(f.t * 0.1 + y * 7) * 0.05) * h, r * w, c,
        0.2 + 0.07 * Math.sin(f.t * 0.5 + x * 20) + f.mid * 0.08, r * h * 1.5);
    }
    for (const s of stars) {
      const tw = 0.5 + 0.5 * Math.sin(f.t * s.speed + s.phase);
      const a = 0.25 + 0.75 * tw * tw;
      const r = Math.max(0.6, s.size * h * 0.0024);
      ctx.fillStyle = rgba(s.tint, a);
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, r, 0, TAU);
      ctx.fill();
      if (s.size > 0.9) glow(ctx, s.x * w, s.y * h, r * 7, s.tint, a * 0.45);
      if (s.flare) {
        const len = h * (0.012 + 0.022 * tw + f.treble * 0.012);
        const x = s.x * w, y = s.y * h;
        neon(ctx, line([[x - len, y], [x + len, y]]), s.tint, h * 0.0012, a * 0.7);
        neon(ctx, line([[x, y - len], [x, y + len]]), s.tint, h * 0.0012, a * 0.7);
      }
    }

    untilNext -= f.dt;
    if (untilNext <= 0) {
      drops.push({ x: aspect * (0.25 + Math.random() * 0.5), y: -0.05, v: 0.15 });
      untilNext = 4.5 + Math.random() * 2;
    }
    if (lastSplash !== null && f.splashId !== lastSplash) {
      drops.push({ x: aspect * (0.35 + Math.random() * 0.3), y: 0.02, v: 1.1 });
      untilNext = 5;
    }
    lastSplash = f.splashId;

    drops = drops.filter((d) => {
      d.v += 1.5 * f.dt;
      d.y += d.v * f.dt;
      if (d.y < FLOOR) return true;
      ripples.push({ x: d.x, age: 0 });
      for (let i = 0; i < 130; i++) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.3;
        const speed = 0.25 + Math.random() ** 1.6 * 1.05;
        const max = 0.9 + Math.random() * 1.3;
        sparks.push({
          x: d.x, y: FLOOR, vx: Math.cos(angle) * speed * 0.8, vy: Math.sin(angle) * speed, life: max, max,
          color: palette([DROP, CYAN, VIOLET, PINK, WHITE], Math.random() * 5), size: 0.002 + Math.random() * 0.004,
        });
      }
      return false;
    });
    for (const d of drops) {
      const x = d.x * h, y = d.y * h, r = h * 0.017;
      const tail = r * (3 + d.v * 5);
      const trail = ctx.createLinearGradient(0, y - tail, 0, y);
      trail.addColorStop(0, rgba(DROP, 0));
      trail.addColorStop(1, rgba(DROP, 0.55));
      ctx.fillStyle = trail;
      ctx.beginPath();
      ctx.moveTo(x, y - tail);
      ctx.lineTo(x + r * 0.6, y);
      ctx.lineTo(x - r * 0.6, y);
      ctx.fill();
      glow(ctx, x, y, r * 7, DROP, 0.8);
      const body = new Path2D();
      body.moveTo(x, y - r * 2.6);
      body.bezierCurveTo(x + r * 0.4, y - r * 1.4, x + r, y - r * 0.7, x + r, y);
      body.arc(x, y, r, 0, Math.PI);
      body.bezierCurveTo(x - r, y - r * 0.7, x - r * 0.4, y - r * 1.4, x, y - r * 2.6);
      ctx.fillStyle = rgba(mix(DROP, WHITE, 0.35), 0.95);
      ctx.fill(body);
      neon(ctx, body, DROP, h * 0.0016, 0.9);
    }

    ripples = ripples.filter((r) => (r.age += f.dt) < 2.4);
    for (const r of ripples) {
      for (let k = 0; k < 3; k++) {
        const age = r.age - k * 0.22;
        if (age <= 0) continue;
        const size = h * 0.34 * (1 - Math.exp(-age * 1.7));
        neon(ctx, ring(r.x * h, FLOOR * h, size, size * 0.16), DROP, h * 0.002, clamp01(1 - age / 1.9) * 0.8, 0.4);
      }
      glow(ctx, r.x * h, FLOOR * h, h * 0.5, CYAN, Math.exp(-r.age * 4), h * 0.3);
    }
    sparks = sparks.filter((s) => (s.life -= f.dt) > 0);
    for (const s of sparks) {
      s.vy += 0.95 * f.dt;
      s.x += s.vx * f.dt;
      s.y += s.vy * f.dt;
      if (s.y > FLOOR + 0.03 && s.vy > 0) { s.vy *= -0.4; s.vx *= 0.7; }
      const a = (s.life / s.max) ** 0.7;
      glow(ctx, s.x * h, s.y * h, s.size * h * 5, s.color, a);
      ctx.fillStyle = rgba(mix(s.color, WHITE, 0.5), a);
      ctx.beginPath();
      ctx.arc(s.x * h, s.y * h, s.size * h, 0, TAU);
      ctx.fill();
    }
  };
};

export const starryDrawer: EffectFactory = () => (ctx, w, h, f) => {
  const u = Math.min(w, h);
  const colors = [CYAN, PINK, YELLOW];
  // Hold each colour, then slide to the next one.
  const shift = f.t / 3;
  const pos = f.index + Math.floor(shift) + clamp01(((shift % 1) - 0.7) / 0.3);
  const lw = u * 0.018;
  const energy = 0.55 + f.beat * 0.45;
  for (let k = 0; k < 3; k++) {
    const breathe = Math.sin(f.t * 1.3 + k + f.index) * u * 0.012;
    const inset = u * (0.09 + k * 0.125) + breathe - f.beat * u * 0.018 * k;
    const x = inset, y = inset, rw = w - inset * 2, rh = h - inset * 2;
    if (rw <= 0 || rh <= 0) continue;
    const color = palette(colors, pos + k);
    neon(ctx, roundRect(x, y, rw, rh, u * 0.03), color, lw * (k ? 0.55 : 1), (k ? 0.4 : 0.62) * energy, k ? 0.3 : 0.6);

    const len = 2 * (rw + rh);
    const dir = k % 2 ? -1 : 1;
    const head = dir * (f.t * u * 1.5 + f.index * u * 0.8);
    for (let trail = 0; trail < (k ? 1 : 2); trail++) {
      const steps = 22;
      for (let i = 0; i < steps; i++) {
        const [px, py] = onRect(x, y, rw, rh, head + (trail * len) / 2 - dir * i * u * 0.05);
        const a = (1 - i / steps) ** 2;
        glow(ctx, px, py, u * (0.05 + 0.1 * a), mix(color, WHITE, a * 0.7), a * (0.75 + f.beat * 0.25));
      }
    }
  }
  if (f.burst > 0) glow(ctx, w / 2, h / 2, w * 0.7, palette(colors, pos), f.burst * 0.6, h * 0.9);
};

export const starryFurniture: EffectFactory = () => {
  let t = 0, bass = 0, mid = 0, aspect = 1;
  const field = createField(112, 100, (u, v, out) => {
    // Layered water ripples; bright where the waves focus light.
    const px = u * TAU * aspect - 250, py = v * TAU - 250;
    let ix = px, iy = py, c = 1;
    for (let n = 0; n < 3; n++) {
      const k = t * (1 - 3.5 / (n + 1.6));
      const nx = px + Math.cos(k - ix) + Math.sin(k + iy);
      iy = py + Math.sin(k - iy) + Math.cos(k + ix);
      ix = nx;
      c += 1 / Math.hypot(px / (Math.sin(ix + k) * 200), py / (Math.cos(iy + k) * 200));
    }
    const wave = Math.max(0, 1.17 - (c / 3) ** 1.4);
    const light = Math.min(1.5, Math.abs(wave) ** 6 * (1.1 + bass * 0.9));
    const flow = 0.5 + 0.5 * Math.sin(u * 3.2 + v * 4.1 + t * 0.6);
    out[0] = light * (30 + 90 * flow * mid) + light ** 3 * 110;
    out[1] = light * (165 + 60 * flow) + 9 * flow;
    out[2] = light * (255 - 70 * flow) + 24 * (1 - flow);
  });
  return (ctx, w, h, f) => {
    t = f.t * 0.55 + 20;
    bass = f.bass + f.burst;
    mid = f.mid;
    aspect = Math.min(3, w / h);
    field(ctx, w, h);
  };
};

export const starrySpotlight: EffectFactory = () => (ctx, w, h, f) => {
  const cx = w / 2, cy = h / 2;
  const color = palette([CYAN, VIOLET, PINK], f.index * 1.2 + f.t * 0.08);
  const breath = 0.5 + 0.5 * Math.sin(f.t * 1.1 + f.index * 2);
  glow(ctx, cx, cy, cx * (0.75 + 0.2 * breath), color, 0.45 + breath * 0.35 + f.burst * 0.4, cy * (0.75 + 0.2 * breath));
  for (let i = 0; i < 3; i++) {
    const r = 0.84 - i * 0.17 + 0.05 * Math.sin(f.t * 1.1 - i * 0.7 + f.index) + f.beat * 0.02;
    neon(ctx, ring(cx, cy, cx * r, cy * r), i ? color : mix(color, WHITE, 0.2), Math.min(cx, cy) * (0.022 - i * 0.005), 0.8 - i * 0.22);
  }
};
