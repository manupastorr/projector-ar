import { CYAN, PINK, SOFT_PASSES, TAU, VIOLET, WHITE, YELLOW, clamp01, curve, glow, line, mix, neon, palette, rgba, ring, smooth, type RGB } from './draw';
import type { EffectFactory } from './types';

const CLUB = [PINK, CYAN, YELLOW, VIOLET] as const;
type Pt = [number, number];
// Handwritten "Yo!" in a 100 x 64 box.
const YO: Pt[][] = [
  curve([8, 18], [10, 9, 19, 7, 19, 17], [19, 28, 21, 35, 28, 34], [35, 33, 39, 20, 41, 10]),
  curve([41, 10], [39, 26, 36, 44, 29, 55], [23, 63, 12, 60, 16, 51], [20, 43, 36, 41, 50, 32]),
  curve([62, 20], [52, 18, 46, 27, 49, 34], [52, 41, 64, 39, 66, 30], [67, 24, 64, 20, 60, 21], [62, 26, 70, 27, 76, 21]),
  curve([91, 6], [89, 16, 87, 25, 85.5, 31]),
  curve([84.2, 38.6], [84.2, 39, 84, 39.4, 83.9, 39.8]),
];
const strokeLength = (s: Pt[]) => s.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - s[i][0], p[1] - s[i][1]), 0);
const YO_LENGTHS = YO.map((s) => Math.max(5, strokeLength(s)));
const YO_TOTAL = YO_LENGTHS.reduce((a, b) => a + b, 0);

function bolt(x0: number, y0: number, x1: number, y1: number, jag: number): Pt[] {
  let pts: Pt[] = [[x0, y0], [x1, y1]];
  for (let k = 0; k < 6; k++, jag /= 1.75) {
    pts = pts.flatMap((p, i): Pt[] => {
      const n = pts[i + 1];
      return n ? [p, [(p[0] + n[0]) / 2 + (Math.random() - 0.5) * jag, (p[1] + n[1]) / 2 + (Math.random() - 0.5) * jag]] : [p];
    });
  }
  return pts;
}

export const bassWall: EffectFactory = () => {
  let start: number | null = null;
  let bolts: Path2D[] = [];
  let sinceBolt = 1;
  let lastBeats = -1;
  let size = '';

  const drawYo = (ctx: CanvasRenderingContext2D, w: number, h: number, progress: number, alpha: number, beat: number) => {
    const k = Math.min(w / 112, h / 74);
    ctx.save();
    ctx.translate(w / 2 - 50 * k, h / 2 - 33 * k);
    ctx.scale(k, k);
    let left = progress * YO_TOTAL;
    YO.forEach((stroke, i) => {
      if (left <= 0) return;
      const part = clamp01(left / YO_LENGTHS[i]);
      left -= YO_LENGTHS[i];
      const pts = stroke.slice(0, Math.max(2, Math.ceil(part * stroke.length)));
      neon(ctx, line(pts), i < 3 ? PINK : CYAN, 1.9, alpha * (0.85 + beat * 0.15), 0.9, SOFT_PASSES);
      const tip = pts[pts.length - 1];
      if (part < 1) glow(ctx, tip[0], tip[1], 9, WHITE, alpha);
    });
    if (progress >= 1) neon(ctx, line(curve([20, 66], [38, 61, 62, 61, 86, 58])), YELLOW, 1, alpha * (0.3 + beat * 0.6), 0.6);
    ctx.restore();
  };

  const drawBass = (ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number, beat: number, bass: number, t: number) => {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.translate(w / 2, h / 2);
    ctx.font = '900 100px "Arial Black", "Archivo Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const width = ctx.measureText('BASS').width;
    const k = Math.min((w * 0.66) / width, (h * 0.62) / 100) * (1 + bass * 0.07);
    glow(ctx, 0, 0, w * 0.48, VIOLET, alpha * (0.25 + beat * 0.4), h * 0.5);
    ctx.scale(k, k * 1.22);
    ctx.transform(1, -0.07, -0.16, 1, 0, 0);
    ctx.lineJoin = 'round';
    ctx.globalAlpha = alpha;
    // Stacked copies make the chunky 3D side of the letters.
    for (let i = 9; i >= 1; i--) {
      ctx.strokeStyle = ctx.fillStyle = rgba(mix([70, 10, 150], [190, 20, 160], i / 9), 1);
      ctx.lineWidth = 7;
      ctx.strokeText('BASS', i * 1.05, i * 1.05 + 3);
    }
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 12; i++) {
      ctx.lineWidth = 30 - i * 1.8;
      ctx.strokeStyle = rgba(CYAN, (0.02 + i * 0.004) * (0.6 + beat));
      ctx.strokeText('BASS', 0, 3);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth = 8;
    ctx.strokeStyle = rgba(mix(CYAN, WHITE, 0.25 + beat * 0.4), 1);
    ctx.strokeText('BASS', 0, 3);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#000';
    ctx.strokeText('BASS', 0, 3);
    const fill = ctx.createLinearGradient(0, -40, 0, 42);
    fill.addColorStop(0, rgba(YELLOW, 1));
    fill.addColorStop(0.45, rgba([255, 110, 90], 1));
    fill.addColorStop(1, rgba(PINK, 1));
    ctx.fillStyle = fill;
    ctx.fillText('BASS', 0, 3);
    // A light sweep crossing the letters.
    const sweep = ((t * 0.45) % 1.6) * width * 1.3 - width * 0.9;
    const shine = ctx.createLinearGradient(sweep, -20, sweep + 45, 10);
    shine.addColorStop(0, rgba(WHITE, 0));
    shine.addColorStop(0.5, rgba(WHITE, 0.75));
    shine.addColorStop(1, rgba(WHITE, 0));
    ctx.fillStyle = shine;
    ctx.fillText('BASS', 0, 3);
    ctx.restore();
  };

  return (ctx, w, h, f) => {
    start ??= f.t;
    const c = (f.t - start) % 17;
    const yo = 1 - smooth(4.6, 5.6, c);
    const bass = smooth(4.8, 5.8, c) * (1 - smooth(16, 17, c));
    if (yo > 0) drawYo(ctx, w, h, clamp01(c / 2.9), yo, f.beat);
    if (bass <= 0) return;
    drawBass(ctx, w, h, bass, Math.max(f.beat, f.burst), Math.max(f.bass, f.burst), f.t);

    sinceBolt += f.dt;
    const key = `${w}x${h}`;
    if (f.beats !== lastBeats || sinceBolt > 0.11 || key !== size) {
      lastBeats = f.beats;
      size = key;
      sinceBolt = 0;
      const r = (a: number, b: number) => a + Math.random() * (b - a);
      bolts = [
        bolt(w * r(0.03, 0.12), 0, w * r(0.06, 0.13), h, h * 0.24),
        bolt(w * r(0.88, 0.97), 0, w * r(0.87, 0.94), h, h * 0.24),
        bolt(0, h * r(0.05, 0.12), w, h * r(0.05, 0.12), h * 0.2),
        bolt(0, h * r(0.88, 0.95), w, h * r(0.88, 0.95), h * 0.2),
        bolt(w * 0.09, h * r(0.2, 0.8), w * r(0.17, 0.26), h * r(0.1, 0.9), h * 0.15),
        bolt(w * 0.91, h * r(0.2, 0.8), w * r(0.74, 0.83), h * r(0.1, 0.9), h * 0.15),
      ].map(line);
    }
    const power = bass * (0.22 + Math.max(f.beat, f.burst) * 0.78);
    bolts.forEach((b, i) => neon(ctx, b, i % 2 ? [120, 200, 255] : [175, 130, 255], h * (i < 4 ? 0.005 : 0.0028), power));
  };
};

export const bassDrawer: EffectFactory = () => (ctx, w, h, f) => {
  const count = w / h > 1.7 ? 2 : 1;
  const r = Math.min(h * 0.44, (w / count) * 0.44);
  const punch = Math.min(1.3, f.bass + f.burst * 0.5);
  const color = palette(CLUB, f.index + f.beats * 0.25);
  const second = palette(CLUB, f.index + 1.5 + f.beats * 0.25);
  for (let s = 0; s < count; s++) {
    // Shake grows with the bass, like a real cone at full volume.
    const shake = punch * r * 0.018;
    const x = (w * (s + 0.5)) / count + Math.sin(f.t * 91 + s) * shake;
    const y = h / 2 + Math.cos(f.t * 83 + s) * shake;
    for (let i = 0; i < 4; i++) {
      const q = (f.t * 0.9 + i / 4) % 1;
      neon(ctx, ring(x, y, r * (1 + q * 1.4)), second, r * 0.012, (1 - q) ** 2 * (0.12 + punch * 0.6), 0.2);
    }
    neon(ctx, ring(x, y, r * 0.98), color, r * 0.03, 0.75 + punch * 0.25);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + Math.PI / 8;
      ctx.fillStyle = rgba(color, 0.8);
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * r * 0.89, y + Math.sin(a) * r * 0.89, r * 0.02, 0, TAU);
      ctx.fill();
    }
    const cone = r * (0.6 + punch * 0.1);
    for (let i = 0; i < 3; i++) {
      neon(ctx, ring(x, y, cone + (r * 0.8 - cone) * ((i + 0.5) / 3)), mix(color, second, i / 2), r * 0.014, 0.35 + punch * 0.4, 0.2);
    }
    const body = ctx.createRadialGradient(x, y, r * 0.15, x, y, cone);
    body.addColorStop(0, rgba(second, 0.1 + punch * 0.5));
    body.addColorStop(0.7, rgba(second, 0.05 + punch * 0.12));
    body.addColorStop(1, rgba(second, 0.15 + punch * 0.3));
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(x, y, cone, 0, TAU);
    ctx.fill();
    const ribs = new Path2D();
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * TAU;
      ribs.moveTo(x + Math.cos(a) * r * 0.27, y + Math.sin(a) * r * 0.27);
      ribs.lineTo(x + Math.cos(a) * cone * 0.95, y + Math.sin(a) * cone * 0.95);
    }
    ctx.strokeStyle = rgba(second, 0.16 + punch * 0.35);
    ctx.lineWidth = Math.max(1, r * 0.008);
    ctx.stroke(ribs);
    neon(ctx, ring(x, y, cone), second, r * 0.022, 0.6 + punch * 0.4);
    const cap = r * (0.2 + punch * 0.075);
    glow(ctx, x, y, cap * 2.6, color, 0.3 + punch * 0.7);
    neon(ctx, ring(x, y, cap), WHITE, r * 0.018, 0.4 + punch * 0.5, 0.2);
  }
};

export const bassFurniture: EffectFactory = () => (ctx, w, h, f) => {
  const k = (Math.min(w, h) / 100) * (0.94 + f.beat * 0.05 + f.burst * 0.05);
  const p = 0.72 + f.beat * 0.28;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(Math.sin(f.t * 1.6) * 0.045);
  ctx.scale(k, k);
  const hop = -f.beat * 3;
  const crown = line([[-25, -19 + hop], [-31, -41 + hop], [-15, -30 + hop], [0, -47 + hop], [15, -30 + hop], [31, -41 + hop], [25, -19 + hop]]);
  crown.closePath();
  ctx.fillStyle = rgba(YELLOW, 0.12 + f.beat * 0.2);
  ctx.fill(crown);
  neon(ctx, crown, YELLOW, 1.7, p);
  for (const [x, y] of [[-31, -41], [0, -47], [31, -41]]) {
    glow(ctx, x, y + hop, 7, PINK, 0.5 + f.beat * 0.5);
    neon(ctx, ring(x, y + hop, 1.6), PINK, 1.2, 1);
  }
  neon(ctx, line([[-21, -23.5 + hop], [21, -23.5 + hop]]), CYAN, 1, p * 0.9);

  neon(ctx, ring(0, 14, 35, 30), CYAN, 1.6, p);
  const e = 6 + f.bass * 1.6;
  for (const x of [-14, 14]) {
    neon(ctx, line([[x - e, 6 - e], [x + e, 6 + e]]), PINK, 2.1, 1);
    neon(ctx, line([[x + e, 6 - e], [x - e, 6 + e]]), PINK, 2.1, 1);
  }
  const open = 7 + f.bass * 7;
  const mouth = new Path2D();
  mouth.moveTo(-21, 21);
  mouth.quadraticCurveTo(0, 25, 21, 21);
  mouth.quadraticCurveTo(17, 23 + open * 1.6, 0, 24 + open * 1.6);
  mouth.quadraticCurveTo(-17, 23 + open * 1.6, -21, 21);
  neon(ctx, mouth, YELLOW, 1.4, p);
  ctx.save();
  ctx.clip(mouth);
  const teeth = new Path2D();
  for (let x = -15; x <= 15; x += 6) { teeth.moveTo(x, 18); teeth.lineTo(x * 0.92, 44); }
  neon(ctx, teeth, WHITE, 0.7, 0.55, 0.3);
  ctx.restore();
  // Spray-paint drips under the face.
  [-18, -4, 11, 22].forEach((x, i) => {
    const y = 14 + 30 * Math.sqrt(1 - (x / 35) ** 2);
    const len = 3 + 4 * (0.5 + 0.5 * Math.sin(f.t * 0.8 + i * 2));
    neon(ctx, line([[x, y], [x, Math.min(48, y + len)]]), CYAN, 1.2, 0.7);
  });
  ctx.restore();
};

export const bassSpotlight: EffectFactory = () => (ctx, w, h, f) => {
  const cx = w / 2, cy = h / 2, u = Math.min(cx, cy);
  const color: RGB = CLUB[(f.beats + f.index) % CLUB.length];
  const hit = Math.max(f.beat ** 1.5, f.burst);
  glow(ctx, cx, cy, cx, color, 0.12 + hit * 0.88, cy);
  const turn = f.t * (f.index % 2 ? -1.4 : 1.4);
  for (let i = 0; i < 8; i++) {
    const a = turn + (i / 8) * TAU;
    const beam = new Path2D();
    beam.moveTo(cx, cy);
    beam.ellipse(cx, cy, cx * 0.8, cy * 0.8, 0, a, a + 0.24);
    beam.closePath();
    ctx.fillStyle = rgba(color, 0.12 + hit * 0.5);
    ctx.fill(beam);
  }
  neon(ctx, ring(cx, cy, cx * 0.86, cy * 0.86), color, u * 0.035, 0.45 + hit * 0.55);
  const r = 0.3 + (1 - f.beat) * 0.5;
  neon(ctx, ring(cx, cy, cx * r, cy * r), WHITE, u * 0.014, hit * 0.8);
};
