import { AMBER, CYAN, PINK, SOFT_PASSES, TAU, WHITE, YELLOW, clamp01, glow, hue, line, mix, neon, palette, rgba, ring, roundRect, smooth, type RGB } from './draw';
import type { EffectFactory } from './types';

const RAINBOW: RGB[] = [[255, 45, 75], [255, 125, 30], [255, 220, 50], [60, 240, 110], [40, 200, 255], [90, 100, 255], [200, 70, 255]];

function archPath(cx: number, base: number, rx: number, ry: number, legs: number) {
  const p = new Path2D();
  p.moveTo(cx - rx, base);
  p.lineTo(cx - rx, base - legs);
  p.ellipse(cx, base - legs, rx, ry, 0, Math.PI, TAU);
  p.lineTo(cx + rx, base);
  return p;
}

export const analogWall: EffectFactory = () => {
  let amount = 0;
  let spin = 0;
  return (ctx, w, h, f) => {
    amount += ((f.vortex ? 1 : 0) - amount) * (1 - Math.exp(-f.dt * 3));
    spin += f.dt * (0.5 + f.mid * 0.9 + f.burst * 2);
    const cx = w / 2, base = h * 1.01, legs = h * 0.2;
    const outerX = w * 0.45, outerY = h * 0.71;
    const gap = Math.min(w, h) * 0.05;
    const inner = RAINBOW.length;
    const hole = archPath(cx, base, outerX - gap * inner, outerY - gap * inner, legs);

    if (amount > 0.01) {
      const vx = cx + Math.sin(f.t * 0.31) * w * 0.03, vy = h * 0.6 + Math.cos(f.t * 0.4) * h * 0.03;
      ctx.save();
      ctx.clip(hole);
      const reach = Math.hypot(w, h) * 0.55;
      // depth 0 is the far end, 1 is at the viewer. The twist grows with distance.
      const at = (depth: number, q: number): [number, number] => {
        const r = reach * depth ** 2.3 + h * 0.006;
        const turn = q + spin * 0.7 + (1 - depth) * 5;
        return [vx + Math.cos(turn) * r, vy + Math.sin(turn) * r * 0.82];
      };
      const arms = 12, steps = 44;
      for (let arm = 0; arm < arms; arm++) {
        const from = (arm / arms) * TAU, to = from + (TAU / arms) * 0.55;
        const edge = Array.from({ length: steps + 1 }, (_, s) => at(s / steps, from));
        const back = Array.from({ length: steps + 1 }, (_, s) => at(1 - s / steps, to));
        const color = hue(arm / arms + spin * 0.05);
        const fill = ctx.createRadialGradient(vx, vy, 0, vx, vy, reach * 0.7);
        fill.addColorStop(0, rgba(mix(color, WHITE, 0.4), 0.85 * amount));
        fill.addColorStop(0.35, rgba(color, (0.42 + f.beat * 0.25) * amount));
        fill.addColorStop(1, rgba(color, 0.12 * amount));
        ctx.fillStyle = fill;
        ctx.fill(line([...edge, ...back]));
        neon(ctx, line(edge), color, h * 0.004, amount * (0.55 + f.treble * 0.3), 0.4);
      }
      const rings = 14;
      for (let i = 0; i < rings; i++) {
        const depth = ((i + spin * 1.8) % rings) / rings;
        const a = amount * smooth(0, 0.25, depth) * (1 - smooth(0.8, 1, depth)) * (0.35 + f.beat * 0.45);
        const r = reach * depth ** 2.3 + h * 0.006;
        neon(ctx, ring(vx, vy, r, r * 0.82), hue(depth * 1.2 - spin * 0.12), h * 0.001 + depth * h * 0.005, a, 0.3);
      }
      glow(ctx, vx, vy, h * 0.16, WHITE, amount * (0.5 + f.beat * 0.5));
      ctx.restore();
    }

    RAINBOW.forEach((color, i) => {
      const bounce = Math.sin(f.t * 2 - i * 0.6) * gap * 0.06 + f.bass * gap * 0.12;
      const arch = archPath(cx, base, outerX - gap * i + bounce, outerY - gap * i + bounce, legs);
      const wave = 0.5 + 0.5 * Math.sin(f.t * 2.4 - i * 0.85);
      neon(ctx, arch, color, gap * 0.2, 0.6 + wave * 0.2 + f.beat * 0.2 + f.burst * 0.2, 0.7, SOFT_PASSES);
      // A pulse of light running along each tube.
      ctx.save();
      ctx.setLineDash([gap * 1.4, w * 0.9]);
      ctx.lineDashOffset = -(f.t * w * 0.28 + i * gap * 2.5);
      neon(ctx, arch, mix(color, WHITE, 0.6), gap * 0.2, 0.75, 0.75, SOFT_PASSES);
      ctx.restore();
    });
  };
};

// dB marks and where each one sits on the dial, 0..1.
const MARKS: [string, number][] = [['20', 0], ['10', 0.22], ['7', 0.36], ['5', 0.46], ['3', 0.58], ['0', 0.74], ['+3', 1]];
const LEVELS = ['bass', 'mid', 'treble', 'bass'] as const;

export const analogDrawer: EffectFactory = () => {
  const needles = [{ pos: 0, vel: 0 }, { pos: 0, vel: 0 }];
  return (ctx, w, h, f) => {
    const count = w / h > 1.5 ? 2 : 1;
    const pad = Math.min(w, h) * 0.05;
    const mw = (w - pad * (count + 1)) / count, mh = h - pad * 2;
    for (let m = 0; m < count; m++) {
      const n = needles[m];
      const source = LEVELS[(f.index + m) % LEVELS.length];
      const target = clamp01(f[source] * 0.92 + f.burst * 0.4 + Math.sin(f.t * 7 + m * 2 + f.index) * 0.015);
      // Damped spring in small steps: swings past the target a little, like a real needle.
      const steps = Math.ceil(f.dt / 0.004);
      for (let i = 0; i < steps; i++) {
        const d = f.dt / steps;
        n.vel += ((target - n.pos) * 210 - n.vel * 17) * d;
        n.pos += n.vel * d;
        if (n.pos < -0.03) { n.pos = -0.03; n.vel *= -0.3; }
        if (n.pos > 1.05) { n.pos = 1.05; n.vel *= -0.3; }
      }

      const x = pad + m * (mw + pad), y = pad;
      const frame = roundRect(x, y, mw, mh, pad);
      ctx.save();
      ctx.clip(frame);
      const px = x + mw / 2, py = y + mh * 1.12;
      const radius = Math.min(mh * 0.86, mw * 0.62);
      const flicker = 0.9 + 0.04 * Math.sin(f.t * 3 + m) + f.beat * 0.06;
      glow(ctx, px, y + mh * 0.8, mw * 0.85, [255, 150, 45], flicker, mh * 1.5);
      glow(ctx, px, y + mh, mw * 0.5, [255, 205, 120], 0.6 * flicker, mh * 0.7);

      const spread = Math.min(0.86, Math.asin(Math.min(0.99, (mw * 0.42) / (radius + mh * 0.125))));
      const angle = (v: number) => -Math.PI / 2 + (v * 2 - 1) * spread;
      const at = (v: number, r: number): [number, number] => [px + Math.cos(angle(v)) * r, py + Math.sin(angle(v)) * r];
      const red: RGB = [255, 40, 25];
      const cream: RGB = [255, 236, 200];
      const lw = mh * 0.012;
      neon(ctx, ring(px, py, radius, radius, angle(0), angle(0.74)), cream, lw, 0.75, 0.3);
      neon(ctx, ring(px, py, radius * 1.015, radius * 1.015, angle(0.75), angle(1)), red, lw * 2.6, 0.75 + (n.pos > 0.74 ? 0.25 : 0), 0.1);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 ${mh * 0.095}px "Avenir Next", system-ui, sans-serif`;
      MARKS.forEach(([label, v], i) => {
        const color = v >= 0.74 ? red : cream;
        neon(ctx, line([at(v, radius), at(v, radius + mh * 0.06)]), color, lw, 0.85, 0.3);
        const next = MARKS[i + 1];
        if (next) {
          for (let k = 1; k < 4; k++) {
            const q = v + ((next[1] - v) * k) / 4;
            ctx.strokeStyle = rgba(q > 0.74 ? red : cream, 0.75);
            ctx.lineWidth = lw * 0.7;
            ctx.stroke(line([at(q, radius), at(q, radius + mh * 0.03)]));
          }
        }
        ctx.fillStyle = rgba(color, 0.95);
        const [tx, ty] = at(v, radius + mh * 0.125);
        ctx.fillText(label, tx, ty);
      });
      ctx.font = `700 ${mh * 0.13}px Georgia, "Times New Roman", serif`;
      ctx.fillStyle = rgba(cream, 0.85);
      ctx.fillText('VU', px, y + mh * 0.62);

      // Dark needle on a lit dial, with a warm edge so it reads on a dim wall.
      const tip = at(n.pos, radius * 1.02);
      const needle = line([[px, py], tip]);
      ctx.strokeStyle = '#1a0800';
      ctx.lineWidth = lw * 3.2;
      ctx.stroke(needle);
      neon(ctx, needle, [255, 90, 40], lw * 0.9, 0.95);
      glow(ctx, px, y + mh, mh * 0.16, red, 0.6);
      ctx.restore();
      neon(ctx, frame, AMBER, pad * 0.16, 0.7, 0.4);
      const peak = smooth(0.74, 0.9, n.pos);
      glow(ctx, x + mw - pad * 1.6, y + pad * 1.6, pad * 1.6, red, 0.2 + peak);
    }
  };
};

export const analogFurniture: EffectFactory = () => {
  let drift = 0;
  return (ctx, w, h, f) => {
    drift += f.dt * (0.35 + f.mid * 0.6);
    const lines = 26;
    const u = Math.min(w, h);
    const colors: RGB[] = [CYAN, [70, 110, 255], PINK, [255, 120, 40], YELLOW, [60, 240, 150]];
    const hills = [0, 1, 2].map((i) => ({
      x: 0.5 + 0.36 * Math.sin(drift * (0.5 + i * 0.17) + i * 2.1),
      y: 0.5 + 0.34 * Math.cos(drift * (0.43 + i * 0.13) + i * 1.7),
      s: i % 2 ? -1 : 1,
    }));
    for (let i = -3; i < lines + 3; i++) {
      const y0 = i / (lines - 1);
      const pts: [number, number][] = [];
      for (let s = 0; s <= 48; s++) {
        const x = s / 48;
        let y = y0 + 0.018 * Math.sin(x * 8 + drift * 3 + i * 0.25) * (0.5 + f.mid) + 0.006 * Math.sin(x * 31 - drift * 9) * f.treble * 2;
        // Lines bend around moving hills, like height lines on a map.
        for (const hill of hills) {
          const dx = x - hill.x, dy = y0 - hill.y;
          y += hill.s * dy * 0.85 * Math.exp(-(dx * dx + dy * dy) * 14);
        }
        pts.push([x * w, y * h]);
      }
      const color = palette(colors, i * 0.24 + drift * 0.5);
      const wave = 0.5 + 0.5 * Math.sin(i * 0.7 - f.t * 3);
      neon(ctx, line(pts), color, u * (0.006 + 0.005 * wave * (0.4 + f.mid)), 0.62 + 0.3 * wave * f.mid + f.burst * 0.3, 0.35);
    }
  };
};

export const analogSpotlight: EffectFactory = () => (ctx, w, h, f) => {
  const cx = w / 2, cy = h / 2;
  // Filament wobble: slow, tiny, never fully still.
  const hum = 0.92 + 0.03 * Math.sin(f.t * 2.3 + f.index) + 0.02 * Math.sin(f.t * 7.1) + f.beat * 0.05 + f.burst * 0.1;
  glow(ctx, cx, cy, cx * 1.35, [255, 125, 35], 0.95 * hum, cy * 1.35);
  glow(ctx, cx, cy, cx, [255, 185, 95], 0.75 * hum, cy);
  glow(ctx, cx, cy, cx * 0.45, [255, 232, 190], 0.6 * hum, cy * 0.45);
  neon(ctx, ring(cx, cy, cx * 0.86, cy * 0.86), AMBER, Math.min(cx, cy) * 0.012, 0.4 * hum, 0.2);
};
