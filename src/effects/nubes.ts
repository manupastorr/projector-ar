/**
 * "Nubes": one hand-painted evening shared by every surface. A small light wanders through the
 * room and wakes each object; Fluffy and Poni follow it. Everything is computed
 * from show time alone, so all surfaces agree without talking to each other.
 */
import type { Point, Surface } from '../../shared/model';
import { surfaceCenter } from '../projector/geometry';
import { project } from '../scan/homography';
import { TAU, clamp01, createField, curve, glow, mix, rgba, seeded, smooth, type RGB } from './draw';
import { LIGHT_LEAD, atStage, stopsOf, walkAt, warmthOf } from './room';
import type { Effect, EffectFactory, Frame } from './types';

const NIGHT: RGB = [24, 30, 78];
const PLUM: RGB = [92, 44, 96];
const CLAY: RGB = [206, 98, 58];
const HONEY: RGB = [255, 190, 96];
/** Deep enough that overlapping light adds up to gold, not white. */
const EMBER: RGB = [255, 148, 52];
const GOLD: RGB = [255, 206, 110];
const CREAM: RGB = [255, 236, 208];
const ROSE: RGB = [238, 146, 138];
const SAGE: RGB = [128, 164, 98];
const OCHRE: RGB = [220, 162, 62];
const INK: RGB = [58, 46, 46];
type Ctx = CanvasRenderingContext2D;
type Pts = readonly (readonly [number, number])[];

const hash = (n: number) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
/** Hand-drawn films redraw each line a few times a second; this gives the same living wobble. */
const boil = (t: number) => Math.floor(t * 5) % 4;

function trace(ctx: Ctx, pts: Pts, wobble: number, seed: number) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => {
    // Neighbouring points drift together; independent jitter would make long curves lumpy.
    const dx = (noise(i * 0.4 + seed * 1.7, seed * 0.6) - 0.5) * wobble, dy = (noise(i * 0.4 + seed * 2.3, seed * 0.9 + 21) - 0.5) * wobble;
    if (i) ctx.lineTo(x + dx, y + dy);
    else ctx.moveTo(x + dx, y + dy);
  });
}
/** A soft brush line: a wide thin wash under a firmer stroke. */
function brush(ctx: Ctx, pts: Pts, color: RGB, width: number, alpha: number, t: number, seed = 0) {
  ctx.lineCap = ctx.lineJoin = 'round';
  trace(ctx, pts, width * 0.7, seed + boil(t) * 17);
  ctx.strokeStyle = rgba(color, alpha * 0.28);
  ctx.lineWidth = width * 2.4;
  ctx.stroke();
  trace(ctx, pts, width * 0.5, seed + 9 + boil(t) * 17);
  ctx.strokeStyle = rgba(color, alpha);
  ctx.lineWidth = width;
  ctx.stroke();
}
function dab(ctx: Ctx, x: number, y: number, rx: number, ry: number, color: RGB, alpha: number, angle = 0) {
  ctx.fillStyle = rgba(color, alpha);
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), angle, 0, TAU);
  ctx.fill();
}

function painted(w: number, h: number, draw: (g: Ctx) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  draw(c.getContext('2d')!);
  return c;
}
/** Smooth random values, for watercolour blotches. */
const noise = (() => {
  const rnd = seeded(5), n = 64, grid = Float32Array.from({ length: n * n }, () => rnd());
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const at = (a: number, b: number) => grid[(((b % n) + n) % n) * n + (((a % n) + n) % n)];
    const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * u, low = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * u;
    return top + (low - top) * v;
  };
})();

let grainTile: HTMLCanvasElement | null = null;
/** Paper tooth. Without it the soft shapes look like plastic. */
function grain(ctx: Ctx, w: number, h: number, strength: number) {
  grainTile ??= painted(192, 192, (g) => {
    const img = g.createImageData(192, 192), rnd = seeded(77);
    for (let i = 0; i < 192 * 192; i++) {
      const x = i % 192, y = (i - x) / 192;
      const fibre = noise(x / 3, y / 11) * 0.5 + rnd() * 0.5;
      img.data[i * 4 + 3] = fibre * 255;
    }
    g.putImageData(img, 0, 0);
  });
  const pattern = ctx.createPattern(grainTile, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.globalAlpha = strength;
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}
let edgeTile: HTMLCanvasElement | null = null;
/** Fades the border to black like a wash that ran out of water, so no hard picture frame shows. */
function tornEdge(ctx: Ctx, w: number, h: number) {
  edgeTile ??= painted(256, 160, (g) => {
    const img = g.createImageData(256, 160);
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 256; x++) {
        const d = Math.min(x / 256, 1 - x / 256, (y / 160) * 0.8, (1 - y / 160) * 0.8);
        const rough = noise(x / 13, y / 13) * 0.026 + noise(x / 4, y / 4) * 0.014;
        img.data[(y * 256 + x) * 4 + 3] = 255 * (1 - smooth(0.004, 0.04, d - rough + 0.01));
      }
    }
    g.putImageData(img, 0, 0);
  });
  ctx.drawImage(edgeTile, 0, 0, w, h);
}

let cloudSprites: HTMLCanvasElement[] | null = null;
function clouds(): HTMLCanvasElement[] {
  return (cloudSprites ??= [3, 14, 29].map((seed) => painted(640, 330, (g) => {
    const rnd = seeded(seed);
    // Big round heads on a nearly flat base, like fair-weather clouds.
    const puffs = Array.from({ length: 9 }, (_, i) => {
      const q = i / 8, r = 34 + Math.sin(q * Math.PI) * 44 + (i % 2 ? 22 : 0) * rnd();
      return { x: 80 + q * 480 + (rnd() - 0.5) * 24, y: 262 - r - (i % 2 ? 44 : 6) * Math.sin(q * Math.PI) * (0.7 + rnd() * 0.6), r };
    });
    for (let i = 0; i < 6; i++) puffs.push({ x: 120 + i * 80, y: 222, r: 42 });
    puffs.sort((a, b) => a.y - b.y);
    for (const p of puffs) {
      const body = g.createRadialGradient(p.x, p.y, p.r * 0.84, p.x, p.y, p.r * 1.06);
      body.addColorStop(0, rgba([214, 200, 220], 1));
      body.addColorStop(1, rgba([214, 200, 220], 0));
      g.fillStyle = body;
      g.fillRect(0, 0, 640, 330);
    }
    g.globalCompositeOperation = 'source-atop';
    // Moonlight from above, house light from below.
    for (const p of puffs) {
      const light = g.createRadialGradient(p.x - p.r * 0.3, p.y - p.r * 0.5, 0, p.x, p.y, p.r);
      light.addColorStop(0, rgba([255, 246, 232], 0.95));
      light.addColorStop(0.55, rgba([244, 216, 214], 0.6));
      light.addColorStop(0.92, rgba([176, 136, 178], 0.35));
      light.addColorStop(1, rgba([150, 112, 160], 0));
      g.fillStyle = light;
      g.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
    }
    const under = g.createLinearGradient(0, 130, 0, 290);
    under.addColorStop(0, rgba(PLUM, 0));
    under.addColorStop(0.6, rgba([150, 84, 124], 0.6));
    under.addColorStop(1, rgba(CLAY, 0.85));
    g.fillStyle = under;
    g.fillRect(0, 0, 640, 330);
    for (let i = 0; i < 900; i++) dab(g, rnd() * 640, rnd() * 330, 2 + rnd() * 16, 1 + rnd() * 5, rnd() > 0.5 ? CREAM : PLUM, 0.035, rnd() * 3);
  })));
}

const BLUSH = { fluffy: [247, 168, 184], poni: [150, 186, 245] } as const satisfies Record<string, RGB>;
const BODY = { fluffy: [255, 243, 230], poni: [226, 214, 250] } as const satisfies Record<string, RGB>;
interface Mood { t: number; beat: number; hop: number; joy: number; sit: boolean; dance: number; lean: number }
const NAMES = { fluffy: 'Fluffy', poni: 'Poni' } as const;
/** One little cloud person, about 2 units tall, standing on the origin. */
function pal(ctx: Ctx, who: 'fluffy' | 'poni', m: Mood) {
  const side = who === 'fluffy' ? 1 : -1, seed = who === 'fluffy' ? 3 : 8;
  const breath = Math.sin(m.t * 1.7 + seed) * 0.035;
  const jump = m.joy * Math.abs(Math.sin(m.t * 7 + seed)) * 0.7;
  const step = m.hop > 0 ? Math.sin(m.t * 11 + seed) * 0.2 : 0;
  dab(ctx, 0, 0.04, 0.85, 0.13, [0, 0, 0], 0.35);
  ctx.save();
  ctx.translate(Math.sin(m.t * 3.1) * 0.12 * m.dance, -jump - m.beat * (m.sit ? 0.08 : 0.2 + 0.3 * m.dance));
  ctx.rotate(Math.sin(m.t * 0.9 + seed) * 0.06 + Math.sin(m.t * 3.1) * 0.16 * m.dance + m.lean * side);
  const base = m.sit ? -0.78 : -1.02;
  for (const x of [-0.3, 0.3]) {
    const leg: Pts = m.sit ? [[x, -0.32], [x + 0.12 * side, -0.12], [x + 0.32 * side, -0.05]] : [[x, -0.4], [x + step * Math.sign(x), 0]];
    brush(ctx, leg, INK, 0.13, 1, m.t, seed);
  }
  const puffs = [[-0.52, 0.12, 0.44], [0.52, 0.12, 0.44], [-0.3, -0.34, 0.47], [0.32, -0.3, 0.46], [0, 0.18, 0.6], [0.02, -0.12, 0.6]];
  for (const [x, y, r] of puffs) dab(ctx, x, base + y, r * (1 + breath) + 0.05, r * (1 - breath) + 0.05, mix(BODY[who], PLUM, 0.5), 1);
  for (const [x, y, r] of puffs) dab(ctx, x, base + y, r * (1 + breath), r * (1 - breath), BODY[who], 1);
  dab(ctx, 0.1, base + 0.44, 0.62, 0.22, mix(BODY[who], HONEY, 0.55), 0.5);
  const blink = (m.t + seed) % 4.3 < 0.13 ? 0.1 : 1;
  for (const x of [-0.24, 0.24]) {
    dab(ctx, x - 0.07 * side, base - 0.04, 0.075, 0.1 * blink, INK, 1);
    dab(ctx, x * 1.75 - 0.05 * side, base + 0.16, 0.14, 0.09, BLUSH[who], 0.85);
  }
  const smile = 0.06 + m.joy * 0.1;
  ctx.beginPath();
  ctx.ellipse(-0.06 * side, base + 0.1, 0.11, smile, 0, 0, Math.PI);
  if (m.joy > 0.3) { ctx.fillStyle = rgba(CLAY, 1); ctx.fill(); }
  ctx.strokeStyle = rgba(INK, 1);
  ctx.lineWidth = 0.045;
  ctx.stroke();
  if (who === 'fluffy') {
    // Headphones, always.
    ctx.beginPath();
    ctx.arc(0, base - 0.12, 0.7, Math.PI * 1.06, Math.PI * 1.94);
    ctx.strokeStyle = rgba(CLAY, 1);
    ctx.lineWidth = 0.1;
    ctx.stroke();
    for (const x of [-0.7, 0.7]) dab(ctx, x, base - 0.02, 0.14, 0.21, OCHRE, 1);
  } else {
    // A knitted hat that has seen a few winters.
    dab(ctx, 0.02, base - 0.68, 0.46, 0.3, SAGE, 1);
    brush(ctx, [[-0.45, base - 0.54], [0, base - 0.62], [0.47, base - 0.52]], CREAM, 0.13, 1, m.t, 4);
    dab(ctx, 0.05, base - 1.02, 0.12, 0.12, CREAM, 1);
  }
  ctx.restore();
}

const heart = (ctx: Ctx, x: number, y: number, s: number, alpha: number) => {
  ctx.fillStyle = rgba(ROSE, alpha);
  ctx.beginPath();
  ctx.moveTo(x, y + s);
  ctx.bezierCurveTo(x - s * 1.7, y - s * 0.3, x - s * 0.7, y - s * 1.4, x, y - s * 0.4);
  ctx.bezierCurveTo(x + s * 0.7, y - s * 1.4, x + s * 1.7, y - s * 0.3, x, y + s);
  ctx.fill();
};

/** Written small under the feet. Drawn at a normal font size, because browsers round tiny ones. */
function nameTag(ctx: Ctx, text: string, x: number, color: RGB) {
  ctx.save();
  ctx.translate(x, 0.42);
  ctx.scale(0.014, 0.014);
  ctx.font = '700 44px "Chalkboard SE", "Comic Neue", cursive';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = rgba(INK, 0.85);
  ctx.lineWidth = 11;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = rgba(color, 1);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

/** One mate for two: it goes to one friend, waits for the sip, and goes back. */
function sharedMate(ctx: Ctx, t: number, alpha: number) {
  const turn = Math.sin(t * 1.5), x = Math.max(-1, Math.min(1, turn * 1.8)) * 0.42, y = -0.62 - 0.1 * Math.abs(x);
  ctx.save();
  ctx.globalAlpha *= alpha;
  brush(ctx, [[x, y - 0.1], [x + Math.sign(turn) * 0.16, y - 0.42]], CREAM, 0.06, 1, t, 2);
  dab(ctx, x, y, 0.21, 0.23, [132, 74, 46], 1);
  dab(ctx, x, y - 0.17, 0.16, 0.06, SAGE, 1);
  for (let i = 0; i < 3; i++) {
    const q = (t * 0.4 + i / 3) % 1;
    dab(ctx, x + Math.sin(q * 6 + i) * 0.09, y - 0.5 - q * 0.9, 0.06 + q * 0.07, 0.06 + q * 0.07, CREAM, Math.sin(q * Math.PI) * 0.35);
  }
  ctx.restore();
}

function note(ctx: Ctx, x: number, y: number, s: number, color: RGB, alpha: number) {
  dab(ctx, x, y, s, s * 0.75, color, alpha, -0.35);
  ctx.strokeStyle = rgba(color, alpha);
  ctx.lineWidth = s * 0.45;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.8, y - s * 0.2);
  ctx.lineTo(x + s * 0.8, y - s * 3.2);
  ctx.quadraticCurveTo(x + s * 1.2, y - s * 2.2, x + s * 2.1, y - s * 2);
  ctx.stroke();
}

/** The wandering light and the pair behind it, drawn wherever they cross this surface. */
function visitors(ctx: Ctx, f: Frame) {
  const { room } = f, { stage } = room;
  const stops = stopsOf(room);
  if (!stops.length) return;
  const lead = f.t + LIGHT_LEAD;
  for (let i = 12; i >= 0; i--) {
    const w = walkAt(stops, lead - i * 0.09, stage);
    const x = w.at.x + Math.sin((lead - i * 0.09) * 1.3) * stage.h * 0.035;
    const y = w.at.y - stage.h * 0.13 + Math.sin((lead - i * 0.09) * 2.1) * stage.h * 0.02;
    atStage(ctx, room, { x, y }, () => {
      const a = 1 - i / 13;
      if (!i) glow(ctx, 0, 0, stage.h * 0.1, EMBER, 0.42 + f.beat * 0.1);
      glow(ctx, 0, 0, stage.h * (0.008 + 0.02 * a), i ? EMBER : GOLD, a * a * (i ? 0.3 : 0.8));
    });
  }
  const walk = walkAt(stops, f.t, stage);
  const joy = Math.exp(-Math.max(0, f.sinceSplash - 0.9) * 0.5) * smooth(0.8, 1.1, f.sinceSplash);
  const resting = walk.hop === 0, sit = resting && walk.act === 'kiss';
  // Each act eases in after they arrive and out before they leave.
  const act = resting ? smooth(0.04, 0.14, walk.rest) * (1 - smooth(0.9, 1, walk.rest)) : 0;
  const kiss = sit ? smooth(0.35, 0.48, walk.rest) * (1 - smooth(0.72, 0.84, walk.rest)) : 0;
  const dance = walk.act === 'dance' ? act : 0;
  // Bigger when the picture is the whole room.
  const size = stage.h * (stops.every((s) => s.id === stops[0].id) ? 0.062 : 0.047);
  atStage(ctx, room, walk.at, () => {
    ctx.scale(size, size);
    const mood = { t: f.t, beat: f.beat, hop: walk.hop, joy, sit, dance, lean: kiss * 0.15 };
    // Close together while resting; hand in hand on the way.
    const gap = sit ? 0.92 : 0.98;
    ctx.save(); ctx.translate(-gap, 0); pal(ctx, 'fluffy', mood); ctx.restore();
    ctx.save(); ctx.translate(gap, 0); pal(ctx, 'poni', mood); ctx.restore();
    if (!resting) {
      const swing = Math.sin(f.t * 5) * 0.08;
      brush(ctx, [[-0.42, -0.72], [0, -0.5 + swing], [0.42, -0.72]], INK, 0.11, 1, f.t, 7);
    }
    if (walk.act === 'mate' && act > 0) sharedMate(ctx, f.t, act);
    nameTag(ctx, NAMES.fluffy, -Math.max(gap, 0.9), CREAM);
    nameTag(ctx, NAMES.poni, Math.max(gap, 0.9), BODY.poni);
    for (let i = 0; i < 4 && dance > 0; i++) {
      const q = (f.t * 0.3 + i / 4) % 1;
      note(ctx, (i % 2 ? 1 : -1) * (0.5 + q * 0.9) + Math.sin(q * 6 + i) * 0.15, -2 - q * 1.5, 0.13, [GOLD, ROSE, CREAM, SAGE][i], Math.sin(q * Math.PI) * dance);
    }
    if (kiss > 0) heart(ctx, 0, -2.25 - kiss * 0.25, 0.4 * kiss * (1 + f.beat * 0.12), 1);
    if (sit || joy > 0.1) {
      for (let i = 0; i < 3; i++) {
        const q = (f.t * 0.28 + i / 3) % 1;
        heart(ctx, Math.sin(q * 5 + i * 2) * 0.35, -2.1 - q * 1.8, 0.16 + 0.08 * i, Math.sin(q * Math.PI) * 0.9);
      }
    }
  });
}

const warmth = (f: Frame) => Math.min(1.2, warmthOf(stopsOf(f.room), f.room.self.id, f.t) + f.burst * 0.8);
const hillAt = (u: number) => 0.86 + 0.028 * Math.sin(u * 5.2 + 0.8) - 0.018 * Math.sin(u * 11);
const PLANT = /plant|planta|pflanze|tree|baum|árbol|arbol/i;

/** Where the tree grows: above the real plant when there is one. */
function treeSide(f: Frame, w: number): number {
  const { surfaces, stage, toCanvas } = f.room;
  const spots = surfaces.filter((s) => s.visible && s.role !== 'wall');
  const plant: Surface | undefined = spots.find((s) => PLANT.test(s.name)) ?? spots.filter((s) => s.role === 'spotlight').pop();
  if (!plant) return 0.76;
  return Math.min(0.82, Math.max(0.18, project(toCanvas, surfaceCenter(plant, stage)).x / w));
}

interface Branch { angle: number; length: number; depth: number; seed: number; kids: Branch[] }
function growBranch(rnd: () => number, depth: number): Branch {
  const spread = 0.34 + rnd() * 0.3;
  const kids = depth >= 6 ? [] : [-spread, spread * (0.75 + rnd() * 0.5), ...(depth === 1 || depth === 3 ? [(rnd() - 0.5) * 0.4] : [])]
    .map((a) => ({ ...growBranch(rnd, depth + 1), angle: a }));
  return { angle: 0, length: (depth ? 0.79 ** depth : 1.15) * (0.85 + rnd() * 0.3), depth, seed: rnd() * 100, kids };
}

function tree(ctx: Ctx, trunk: Branch, x: number, y: number, size: number, grown: number, f: Frame): Point[] {
  const wood = Array.from({ length: 7 }, () => new Path2D());
  const leaves: { x: number; y: number; s: number; seed: number }[] = [];
  const hooks: Point[] = [];
  const walk = (b: Branch, px: number, py: number, heading: number) => {
    const g = smooth(b.depth * 0.115, b.depth * 0.115 + 0.3, grown);
    if (g <= 0) return;
    const wind = (Math.sin(f.t * 0.6 + b.depth * 0.5) + 0.5 * Math.sin(f.t * 1.37 + b.seed)) * 0.012 * b.depth;
    const a = heading + b.angle + wind, len = b.length * size * g;
    const ex = px + Math.sin(a) * len, ey = py - Math.cos(a) * len;
    const bend = (hash(b.seed) - 0.5) * len * 0.35;
    wood[b.depth].moveTo(px, py);
    wood[b.depth].quadraticCurveTo((px + ex) / 2 + Math.cos(a) * bend, (py + ey) / 2 + Math.sin(a) * bend, ex, ey);
    if (b.depth === 3) hooks.push({ x: ex, y: ey });
    if (b.depth >= 4) leaves.push({ x: ex, y: ey, s: g, seed: b.seed }, { x: (px + ex) / 2, y: (py + ey) / 2, s: g, seed: b.seed + 7 });
    b.kids.forEach((k) => walk(k, ex, ey, a));
  };
  walk(trunk, x, y, 0);
  ctx.lineCap = 'round';
  wood.forEach((p, d) => {
    const width = size * 0.27 * 0.6 ** d;
    ctx.strokeStyle = rgba([66, 38, 44], 1);
    ctx.lineWidth = width;
    ctx.stroke(p);
    ctx.save();
    ctx.translate(-width * 0.2, -width * 0.05);
    ctx.strokeStyle = rgba([176, 104, 66], 0.65);
    ctx.lineWidth = width * 0.34;
    ctx.stroke(p);
    ctx.restore();
  });
  const greens: RGB[] = [SAGE, [92, 134, 88], OCHRE, [206, 120, 66], [160, 180, 104]];
  for (const l of leaves) {
    for (let i = 0; i < 3; i++) {
      const r = size * (0.085 + hash(l.seed + i) * 0.075) * l.s;
      const a = hash(l.seed * 3 + i) * TAU + Math.sin(f.t * 1.1 + l.seed) * 0.25;
      dab(ctx, l.x + Math.cos(a) * r * 1.1, l.y + Math.sin(a) * r * 1.1, r, r * 0.52, greens[Math.floor(hash(l.seed * 7 + i) * greens.length)], 0.8, a);
    }
  }
  return hooks;
}

function lantern(ctx: Ctx, at: Point, drop: number, r: number, f: Frame, i: number) {
  const a = Math.sin(f.t * 0.9 + i * 1.9) * 0.09;
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(a);
  brush(ctx, [[0, 0], [0, drop]], [140, 92, 70], r * 0.09, 0.8, f.t, i);
  const flame = 0.72 + 0.08 * Math.sin(f.t * 5 + i * 3) + 0.05 * Math.sin(f.t * 11 + i) + f.beat * 0.26;
  glow(ctx, 0, drop + r, r * 5, HONEY, flame * 0.5);
  dab(ctx, 0, drop + r, r * 0.8, r, i % 2 ? CLAY : OCHRE, 0.95);
  glow(ctx, 0, drop + r * 1.15, r * 1.2, CREAM, flame);
  for (const k of [-0.45, 0, 0.45]) brush(ctx, [[k * r, drop + r * 0.12], [k * r * 1.5, drop + r], [k * r, drop + r * 1.88]], [120, 52, 40], r * 0.05, 0.55, f.t, i + k);
  ctx.restore();
}

function home(ctx: Ctx, x: number, y: number, s: number, f: Frame) {
  const flame = 0.85 + 0.08 * Math.sin(f.t * 2.3) + 0.05 * Math.sin(f.t * 7.7);
  for (let i = 0; i < 5; i++) {
    const q = (f.t * 0.07 + i / 5) % 1;
    dab(ctx, x + s * (0.45 + Math.sin(q * 5 + i) * 0.16 + q * 0.5), y - s * (1.7 + q * 1.5), s * (0.08 + q * 0.2), s * (0.07 + q * 0.15), [206, 180, 196], (1 - q) * 0.3 * smooth(0, 0.15, q));
  }
  dab(ctx, x + s * 0.45, y - s * 1.4, s * 0.1, s * 0.28, [112, 56, 52], 1);
  const shape = (pts: Pts, c: RGB) => { trace(ctx, pts, s * 0.03, 5 + boil(f.t) * 17); ctx.closePath(); ctx.fillStyle = rgba(c, 1); ctx.fill(); };
  shape([[x - s * 0.72, y + s * 0.1], [x - s * 0.7, y - s * 0.8], [x + s * 0.7, y - s * 0.82], [x + s * 0.72, y + s * 0.1]], [150, 82, 66]);
  shape([[x - s * 0.95, y - s * 0.72], [x - s * 0.05, y - s * 1.55], [x + s * 0.96, y - s * 0.74]], [86, 46, 74]);
  glow(ctx, x - s * 0.3, y - s * 0.4, s * 1.6, HONEY, 0.5 * flame);
  for (const wx of [-0.32, 0.3]) {
    shape([[x + s * (wx - 0.17), y - s * 0.22], [x + s * (wx - 0.17), y - s * 0.6], [x + s * (wx + 0.17), y - s * 0.6], [x + s * (wx + 0.17), y - s * 0.22]], mix(HONEY, CREAM, 0.35 * flame));
    brush(ctx, [[x + s * wx, y - s * 0.6], [x + s * wx, y - s * 0.22]], [112, 56, 52], s * 0.035, 1, f.t, wx);
  }
  brush(ctx, [[x - s * 0.95, y - s * 0.72], [x - s * 0.05, y - s * 1.55], [x + s * 0.96, y - s * 0.74]], ROSE, s * 0.045, 0.7, f.t, 3);
}

const SIII: Pts[] = [
  curve([20, 26], [14, 16, 2, 20, 6, 30], [9, 38, 24, 36, 21, 48], [18, 60, 4, 58, 2, 49]),
  curve([31, 32], [30, 40, 27, 50, 32, 55], [35, 58, 39, 54, 41, 50]),
  curve([48, 32], [47, 40, 44, 50, 49, 55], [52, 58, 56, 54, 58, 50]),
  curve([65, 32], [64, 40, 61, 50, 66, 55], [70, 58, 76, 52, 80, 44]),
  [[32, 20], [32.6, 20.6]], [[49, 19], [49.6, 19.6]], [[66, 18], [66.6, 18.6]],
];
/** A drop falls, bursts into paint, and the shy "siii" writes itself. */
function siii(ctx: Ctx, w: number, h: number, f: Frame) {
  const age = f.sinceSplash;
  if (age > 7) return;
  const x = w * 0.5, floor = h * hillAt(0.5), fall = 0.9;
  if (age < fall) {
    const y = -h * 0.05 + (floor + h * 0.05) * (age / fall) ** 2, r = h * 0.02;
    glow(ctx, x, y, r * 5, HONEY, 0.7);
    dab(ctx, x, y - r * 1.2, r * 0.45, r * 1.9, GOLD, 0.9);
    dab(ctx, x, y, r, r * 1.15, CREAM, 1);
    return;
  }
  const a = age - fall, fade = 1 - smooth(4.4, 6, a);
  glow(ctx, x, floor, h * 0.6, HONEY, Math.exp(-a * 2.6) * 0.9);
  for (let i = 0; i < 70; i++) {
    const angle = -Math.PI / 2 + (hash(i) - 0.5) * 2.5, speed = h * (0.35 + hash(i + 200) * 0.85);
    const land = 0.7 + hash(i + 300) * 1.1, q = Math.min(a, land);
    const px = x + Math.cos(angle) * speed * q * 0.9, py = Math.min(floor + h * 0.06, floor + Math.sin(angle) * speed * q + h * 0.52 * q * q);
    const s = h * (0.005 + hash(i + 400) * 0.013) * (1 - smooth(1.2, 3.6, a));
    dab(ctx, px, py, s, s * 0.85, [GOLD, ROSE, CLAY, CREAM, OCHRE][i % 5], 0.95);
  }
  if (fade <= 0) return;
  const k = h * 0.0062;
  ctx.save();
  // Written in the open sky beside the tree.
  ctx.translate(w * (treeSide(f, w) > 0.5 ? 0.38 : 0.62) - 41 * k, h * 0.3 - 20 * k - Math.sin(a) * h * 0.008);
  ctx.scale(k, k);
  let left = smooth(0.15, 2.1, a) * SIII.length;
  for (const [i, stroke] of SIII.entries()) {
    const part = clamp01(left);
    left -= 1;
    if (part <= 0) continue;
    trace(ctx, stroke.slice(0, Math.max(2, Math.ceil(stroke.length * part))), 0.9, boil(f.t) + i * 5);
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const [color, width, alpha] of [[PLUM, 6.4, 0.55], [i % 2 ? GOLD : CREAM, 4, 1]] as const) {
      ctx.strokeStyle = rgba(color, alpha * fade);
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }
  ctx.restore();
}

export const nubesWall: EffectFactory = () => {
  let start: number | null = null, t = 0;
  const trunk = growBranch(seeded(12), 0);
  const sky = createField(96, 60, (u, v, out) => {
    const blot = noise(u * 5 + t * 0.03, v * 4 + 3) * 0.6 + noise(u * 13 - t * 0.04, v * 11) * 0.4;
    const q = clamp01(v * 1.08 + (blot - 0.5) * 0.38);
    const c = q < 0.55 ? mix(NIGHT, PLUM, q / 0.55) : mix(PLUM, CLAY, Math.min(1, (q - 0.55) / 0.4));
    const light = 0.62 + blot * 0.5;
    out[0] = c[0] * light; out[1] = c[1] * light; out[2] = c[2] * light;
  });
  const stars = Array.from({ length: 46 }, (_, i) => ({ x: hash(i + 1), y: hash(i + 90) ** 1.4 * 0.56, s: 0.4 + hash(i + 170) }));
  return (ctx, w, h, f) => {
    start ??= f.t;
    t = f.t;
    const grown = clamp01(0.3 + (f.t - start) / 16);
    const treeU = treeSide(f, w), away = treeU > 0.5 ? -1 : 1;
    sky(ctx, w, h);

    for (const [i, s] of stars.entries()) {
      const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(f.t * (0.5 + s.s) + i * 2)) ** 2, r = h * 0.0085 * s.s * (1 + f.treble * (0.35 + 1.1 * hash(i + 400)));
      const x = s.x * w, y = s.y * h;
      brush(ctx, [[x - r, y], [x + r, y]], CREAM, r * 0.28, a * 0.8, f.t, i);
      brush(ctx, [[x, y - r * 1.3], [x, y + r * 1.3]], CREAM, r * 0.28, a * 0.8, f.t, i + 60);
    }

    // The moon keeps its crack, mended with gold.
    const mx = w * (0.5 + away * 0.3), my = h * 0.22, mr = h * 0.085;
    glow(ctx, mx, my, mr * (4 + f.bass * 1.5), [255, 226, 180], 0.4 + f.bass * 0.14 + 0.04 * Math.sin(f.t * 0.7));
    dab(ctx, mx, my, mr, mr, [250, 228, 190], 1);
    dab(ctx, mx - mr * 0.3, my - mr * 0.2, mr * 0.22, mr * 0.17, [228, 194, 160], 0.6);
    dab(ctx, mx + mr * 0.35, my + mr * 0.4, mr * 0.16, mr * 0.12, [228, 194, 160], 0.6);
    const crack: Pts = [[mx + mr * 0.15, my - mr * 0.98], [mx + mr * 0.02, my - mr * 0.5], [mx + mr * 0.24, my - mr * 0.15], [mx + mr * 0.02, my + mr * 0.25], [mx + mr * 0.12, my + mr * 0.6]];
    brush(ctx, crack, [214, 140, 30], mr * 0.07, 1, f.t, 2);
    glow(ctx, mx + mr * 0.1, my, mr * 0.9, GOLD, 0.2 + f.beat * 0.2);

    const sprites = clouds();
    for (let i = 0; i < 5; i++) {
      const depth = 0.55 + hash(i + 3) * 0.6, cw = h * 0.62 * depth, ch = cw * 0.515;
      const span = w + cw * 1.2;
      const x = ((((hash(i + 30) + i * 0.21) * span + f.t * h * 0.011 * depth) % span) + span) % span - cw * 1.1;
      const y = h * (0.09 + 0.36 * hash(i + 50)) + Math.sin(f.t * 0.25 + i * 2) * h * 0.012;
      const puff = 1 + 0.018 * Math.sin(f.t * 0.5 + i) + f.bass * (0.04 + 0.05 * hash(i + 60));
      ctx.globalAlpha = Math.min(0.97, 0.6 + depth * 0.36);
      ctx.drawImage(sprites[i % 3], x - (cw * (puff - 1)) / 2, y - (ch * (puff - 1)) / 2, cw * puff, ch * puff);
      ctx.globalAlpha = 1;
    }

    const ridge = (lift: number, color: RGB, freq: number) => {
      ctx.fillStyle = rgba(color, 1);
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i <= 40; i++) ctx.lineTo((i / 40) * w, h * (hillAt((i / 40) * freq) - lift));
      ctx.lineTo(w, h);
      ctx.fill();
    };
    ridge(0.075, [96, 50, 84], 1.7);
    glow(ctx, w * 0.5, h * 0.9, w * 0.5, CLAY, 0.35, h * 0.22);
    const hx = w * (0.5 + away * 0.27);
    ridge(0, [62, 66, 46], 1);
    home(ctx, hx, h * (hillAt(hx / w) + 0.012), h * 0.095, f);

    const tx = treeU * w, ty = h * (hillAt(treeU) + 0.02);
    // Bass leans the whole tree, a little more at the top.
    const sway = Math.sin(f.t * 1.9) * (0.008 + 0.075 * f.bass);
    ctx.save();
    ctx.transform(1, 0, -sway, 1, sway * ty, 0);
    const hooks = tree(ctx, trunk, tx, ty, h * 0.155, grown, f);
    const lit = smooth(0.75, 1, grown);
    if (lit > 0) {
      ctx.globalAlpha = lit;
      hooks.filter((_, i) => i % 3 === 0).slice(0, 5).forEach((p, i) => lantern(ctx, p, h * (0.035 + hash(i) * 0.05), h * 0.017, f, i));
    }
    ctx.restore();
    if (lit > 0) {
      ctx.globalAlpha = lit;
      // A hammock between trunk and post.
      const px = tx + away * h * 0.4, top = ty - h * 0.15, sag = h * (0.085 + 0.006 * Math.sin(f.t * 0.8));
      const swing = Math.sin(f.t * 0.8) * h * 0.012;
      brush(ctx, [[px, h * (hillAt(px / w) + 0.01)], [px + h * 0.004, top - h * 0.03]], [104, 60, 54], h * 0.012, 1, f.t, 6);
      for (let k = 0; k < 6; k++) {
        const pts = Array.from({ length: 13 }, (_, i): [number, number] => {
          const q = i / 12, belly = Math.sin(q * Math.PI);
          return [tx + (px - tx) * q + swing * belly, top + sag * belly * (0.72 + k * 0.1)];
        });
        brush(ctx, pts, [CLAY, CREAM, OCHRE, ROSE, CREAM, CLAY][k], h * 0.0065, 0.95, f.t, k * 13);
      }
      ctx.globalAlpha = 1;
    }

    for (let c = 0; c < 3; c++) {
      ctx.beginPath();
      for (let i = c; i < 130; i += 3) {
        const u = hash(i + 500), x = u * w, y = h * (hillAt(u) + hash(i + 700) * 0.1);
        // The meadow is a quiet equalizer: low notes on the left, high ones on the right.
        const level = u < 0.5 ? f.bass + (f.mid - f.bass) * u * 2 : f.mid + (f.treble - f.mid) * (u * 2 - 1);
        const len = h * (0.014 + hash(i + 900) * 0.022) * (0.9 + level * 1.7);
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x, y - len * 0.6, x + len * (0.25 * Math.sin(f.t * 0.9 + u * 9) + 0.1), y - len);
      }
      ctx.strokeStyle = rgba([[110, 116, 84], [150, 108, 78], [84, 92, 88]][c] as unknown as RGB, 0.9);
      ctx.lineWidth = h * 0.0032;
      ctx.stroke();
    }
    for (let i = 0; i < 14; i++) {
      const x = w * (hash(i + 11) + 0.03 * Math.sin(f.t * 0.3 + i)), y = h * (0.62 + 0.3 * hash(i + 21) + 0.025 * Math.sin(f.t * 0.43 + i * 2));
      glow(ctx, x, y, h * 0.016, HONEY, (0.5 + 0.5 * Math.sin(f.t * 1.1 + i * 2.4)) ** 3);
    }
    siii(ctx, w, h, f);
    visitors(ctx, f);
    grain(ctx, w, h, 0.2);
    tornEdge(ctx, w, h);
  };
};

/** Small keepsakes in the drawers, in a box about 2 units high. */
const KEEPSAKES: ((ctx: Ctx, f: Frame) => void)[] = [
  // Mate.
  (ctx, f) => {
    for (let i = 0; i < 3; i++) {
      const q = (f.t * 0.22 + i / 3) % 1;
      dab(ctx, Math.sin(q * 6 + i) * 0.14 - 0.1, -0.6 - q * 0.75, 0.1 + q * 0.1, 0.12 + q * 0.1, CREAM, Math.sin(q * Math.PI) * 0.35);
    }
    brush(ctx, [[0.12, -0.3], [0.42, -0.98], [0.56, -1.02]], [226, 214, 190], 0.08, 1, f.t, 1);
    dab(ctx, 0, 0.18, 0.62, 0.66, [156, 86, 46], 1);
    dab(ctx, -0.2, 0.05, 0.18, 0.36, [206, 134, 78], 0.55, 0.2);
    dab(ctx, 0, -0.4, 0.45, 0.15, [214, 190, 150], 1);
    dab(ctx, 0, -0.4, 0.36, 0.1, SAGE, 1);
  },
  // One of her records.
  (ctx, f) => {
    dab(ctx, 0, 0, 0.92, 0.92, [38, 26, 38], 1);
    for (const r of [0.8, 0.66, 0.52]) { ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.strokeStyle = rgba(ROSE, 0.35); ctx.lineWidth = 0.025; ctx.stroke(); }
    ctx.save();
    ctx.rotate(f.t * 1.9);
    for (const a of [0, Math.PI]) { ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 0.88, a, a + 0.4); ctx.fillStyle = rgba(CREAM, 0.16); ctx.fill(); }
    dab(ctx, 0, 0, 0.34, 0.34, CLAY, 1);
    for (const [x, y, r] of [[-0.1, 0.03, 0.09], [0.1, 0.03, 0.09], [0, -0.04, 0.12]]) dab(ctx, x, y, r, r, CREAM, 1);
    ctx.restore();
  },
  // A jar of stars.
  (ctx, f) => {
    glow(ctx, 0, 0.1, 1.2, HONEY, 0.5 + f.beat * 0.2);
    for (let i = 0; i < 9; i++) {
      const x = (hash(i) - 0.5) * 0.8 + Math.sin(f.t * 0.7 + i) * 0.05, y = 0.62 - hash(i + 9) * 1.05 + Math.sin(f.t * 0.9 + i * 2) * 0.06;
      const r = 0.07 + 0.05 * (0.5 + 0.5 * Math.sin(f.t * 2 + i * 3));
      brush(ctx, [[x - r, y], [x + r, y]], CREAM, 0.045, 1, f.t, i);
      brush(ctx, [[x, y - r * 1.3], [x, y + r * 1.3]], GOLD, 0.045, 1, f.t, i + 20);
    }
    brush(ctx, [[-0.42, -0.62], [-0.58, -0.4], [-0.58, 0.7], [-0.45, 0.82], [0.45, 0.82], [0.58, 0.7], [0.58, -0.4], [0.42, -0.62]], [190, 200, 220], 0.06, 0.8, f.t, 2);
    brush(ctx, [[-0.45, -0.72], [0.45, -0.72]], OCHRE, 0.18, 1, f.t, 3);
  },
  // A postcard from El Árbol.
  (ctx, f) => {
    ctx.rotate(-0.1 + Math.sin(f.t * 0.8) * 0.03);
    ctx.fillStyle = rgba([240, 218, 184], 1);
    ctx.fillRect(-1.15, -0.72, 2.3, 1.44);
    brush(ctx, [[0.05, -0.55], [0.05, 0.55]], [176, 132, 102], 0.03, 0.9, f.t, 1);
    for (let i = 0; i < 4; i++) brush(ctx, [[0.22, -0.02 + i * 0.16], [0.55, -0.05 + i * 0.16], [0.95 - hash(i) * 0.25, -0.02 + i * 0.16]], PLUM, 0.035, 0.8, f.t, i * 4);
    ctx.fillStyle = rgba(CLAY, 1);
    ctx.fillRect(0.68, -0.6, 0.34, 0.4);
    heart(ctx, 0.85, -0.4, 0.1, 1);
    brush(ctx, [[-0.56, 0.48], [-0.54, 0], [-0.58, -0.18]], [104, 60, 54], 0.1, 1, f.t, 8);
    for (let i = 0; i < 9; i++) dab(ctx, -0.56 + (hash(i) - 0.5) * 0.75, -0.24 + (hash(i + 5) - 0.5) * 0.5, 0.15, 0.11, i % 3 ? SAGE : OCHRE, 0.9);
  },
];

/** Wood painted by hand, with old cracks. Redrawn only when the canvas size changes. */
function woodPanel(w: number, h: number, seed: number, tint: RGB) {
  return painted(w, h, (g) => {
    const u = Math.min(w, h), rnd = seeded(seed + 31);
    g.fillStyle = rgba(mix(tint, [0, 0, 0], 0.5), 1);
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 150; i++) {
      const y = rnd() * h, x = rnd() * w, len = w * (0.15 + rnd() * 0.5);
      g.strokeStyle = rgba(rnd() > 0.5 ? mix(tint, HONEY, 0.35) : mix(tint, NIGHT, 0.6), 0.1 + rnd() * 0.14);
      g.lineWidth = u * (0.006 + rnd() * 0.03);
      g.beginPath();
      g.moveTo(x - len / 2, y);
      g.bezierCurveTo(x - len / 4, y + u * 0.03 * (rnd() - 0.5), x + len / 4, y + u * 0.05 * (rnd() - 0.5), x + len / 2, y);
      g.stroke();
    }
    brush(g, [[u * 0.12, u * 0.12], [w - u * 0.12, u * 0.13], [w - u * 0.13, h - u * 0.12], [u * 0.12, h - u * 0.13], [u * 0.12, u * 0.12]], mix(tint, CREAM, 0.45), u * 0.016, 0.7, 0, seed);
  });
}

export const nubesDrawer: EffectFactory = () => {
  let panel: HTMLCanvasElement | null = null, key = '';
  return (ctx, w, h, f) => {
    const u = Math.min(w, h), warm = warmth(f);
    const tint = [PLUM, CLAY, [60, 84, 110], [120, 92, 50]][f.index % 4] as RGB;
    if (key !== `${w}x${h}:${f.index}` || !panel) {
      key = `${w}x${h}:${f.index}`;
      panel = woodPanel(w, h, f.index, tint);
    }
    ctx.drawImage(panel, 0, 0, w, h);
    ctx.fillStyle = rgba([0, 0, 0], 0.3 * (1 - clamp01(warm)));
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.4, cy = h * 0.5;
    // Gold in the cracks: always faintly there, flowing when the light is near.
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + hash(i + f.index * 10) * 0.8;
      const ex = cx + Math.cos(a) * w * 0.7, ey = cy + Math.sin(a) * h * 0.75;
      const pts = Array.from({ length: 9 }, (_, k): [number, number] => {
        const q = k / 8, off = k ? (hash(i * 20 + k + f.index * 7) - 0.5) * u * 0.2 : 0;
        return [cx + (ex - cx) * q - Math.sin(a) * off, cy + (ey - cy) * q + Math.cos(a) * off];
      });
      ctx.lineCap = ctx.lineJoin = 'round';
      trace(ctx, pts, 0, 0);
      ctx.strokeStyle = rgba([176, 116, 40], 0.45 + 0.3 * warm);
      ctx.lineWidth = u * 0.014;
      ctx.stroke();
      const len = Math.hypot(ex - cx, ey - cy);
      ctx.save();
      ctx.setLineDash([len * 0.35, len * 0.95]);
      ctx.lineDashOffset = -(f.t * len * 0.32 + i * len * 0.3);
      for (const [k, al] of [[5, 0.1], [2.6, 0.22], [1.1, 0.95]]) {
        ctx.strokeStyle = rgba(k > 2 ? HONEY : mix(GOLD, CREAM, 0.4), al * (0.15 + warm * 0.85));
        ctx.lineWidth = u * 0.016 * k;
        ctx.stroke();
      }
      ctx.restore();
    }

    // The front slides down and shows what is kept inside.
    const open = smooth(0.25, 1, warm);
    if (open > 0.01) {
      const bw = Math.min(w * 0.5, h * 1.15), bh = h * 0.72 * open;
      const x0 = cx - bw / 2, x1 = cx + bw / 2, y0 = h * 0.14, y1 = y0 + bh, inset = bh * 0.17, back = bw * 0.1;
      const face = (pts: Pts, c: RGB, a = 1) => { trace(ctx, pts, 0, 0); ctx.closePath(); ctx.fillStyle = rgba(c, a); ctx.fill(); };
      ctx.save();
      trace(ctx, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], u * 0.012, 3 + boil(f.t) * 7);
      ctx.closePath();
      ctx.clip();
      face([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], [30, 14, 16]);
      face([[x0, y1], [x0 + back, y1 - inset], [x1 - back, y1 - inset], [x1, y1]], [158, 84, 46]);
      face([[x0, y0], [x0 + back, y0 + inset], [x0 + back, y1 - inset], [x0, y1]], [96, 46, 36]);
      face([[x1, y0], [x1 - back, y0 + inset], [x1 - back, y1 - inset], [x1, y1]], [78, 36, 34]);
      face([[x0 + back, y0 + inset], [x1 - back, y0 + inset], [x1 - back, y1 - inset], [x0 + back, y1 - inset]], [58, 26, 30]);
      glow(ctx, cx, y1 - inset, bw * 0.7, HONEY, 0.75 * open, bh * 0.8);
      ctx.translate(cx, h * 0.5 + Math.sin(f.t * 1.2) * h * 0.012);
      const s = h * 0.25 * (0.7 + open * 0.3);
      ctx.scale(s, s);
      KEEPSAKES[f.index % KEEPSAKES.length](ctx, f);
      ctx.restore();
      brush(ctx, [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], GOLD, u * 0.013, open, f.t, 4);
    }
    visitors(ctx, f);
    grain(ctx, w, h, 0.22);
  };
};

/** A knitted blanket, stitch by stitch. */
function blanket(w: number, h: number) {
  const rows = 30, sh = h / rows, cols = Math.max(8, Math.round(w / (sh * 1.25))), sw = w / cols;
  const colors: RGB[] = [CLAY, CLAY, CREAM, OCHRE, PLUM, PLUM, ROSE, CREAM, [70, 88, 124], [70, 88, 124], OCHRE, CLAY];
  return painted(w, h, (g) => {
    g.fillStyle = 'rgb(34 16 24)';
    g.fillRect(0, 0, w, h);
    g.lineCap = 'round';
    for (let r = 0; r < rows + 1; r++) {
      for (let c = 0; c < cols; c++) {
        // A row of little hearts and zigzags, as on a winter jumper.
        const band = r % 12, zig = Math.abs((c % 6) - 3);
        const base = band === 4 + (zig > 1 ? 1 : 0) ? CREAM : band === 9 && c % 4 < 2 ? HONEY : colors[band];
        const x = (c + 0.5) * sw, y = (r + 0.5) * sh, tone = mix(base, [0, 0, 0], 0.12 + hash(r * 91 + c) * 0.3);
        g.strokeStyle = rgba(tone, 1);
        g.lineWidth = sw * 0.36;
        for (const d of [-1, 1]) {
          g.beginPath();
          g.moveTo(x + d * sw * 0.32, y - sh * 0.62);
          g.quadraticCurveTo(x + d * sw * 0.26, y, x + d * sw * 0.05, y + sh * 0.42);
          g.stroke();
        }
      }
    }
  });
}

export const nubesFurniture: EffectFactory = () => {
  let knit: HTMLCanvasElement | null = null, key = '', t = 0, warm = 0;
  // Soft light and folds moving over the wool like slow breath; drawn as darkness on top.
  const folds = createField(48, 40, (u, v, out) => {
    const wave = 0.5 + 0.5 * Math.sin(u * 5 + v * 2.4 + Math.sin(v * 5 + t * 0.4) * 0.9 - t * 0.55);
    const near = Math.exp(-((u - 0.5) ** 2 + (v - 0.55) ** 2) * 5);
    const l = 0.24 + wave * 0.3 + (0.12 + warm * 0.42) * near;
    out[0] = 255 * Math.min(1, l * 1.12); out[1] = 235 * Math.min(1, l * 0.98); out[2] = 220 * Math.min(1, l * 0.86);
  });
  return (ctx, w, h, f) => {
    if (key !== `${w}x${h}` || !knit) { key = `${w}x${h}`; knit = blanket(w, h); }
    t = f.t;
    warm = warmth(f) + f.beat * 0.08;
    folds(ctx, w, h);
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(knit, 0, 0, w, h);
    ctx.restore();
    glow(ctx, w * 0.5, h * 0.5, w * 0.6, HONEY, warm * 0.22, h * 0.6);
    visitors(ctx, f);
    tornEdge(ctx, w, h);
  };
};

const lamp: Effect = (ctx, w, h, f) => {
  const cx = w / 2, cy = h / 2, u = Math.min(cx, cy), warm = warmth(f);
  const flame = (0.4 + warm * 0.6) * (0.9 + 0.05 * Math.sin(f.t * 2.1) + 0.04 * Math.sin(f.t * 6.7) + 0.03 * Math.sin(f.t * 13));
  glow(ctx, cx, cy, cx * 1.4, CLAY, 0.8 * flame, cy * 1.4);
  glow(ctx, cx, cy, cx * 1.05, HONEY, 0.85 * flame, cy * 1.05);
  glow(ctx, cx, cy, cx * 0.55, CREAM, 0.7 * flame, cy * 0.55);
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < 7; k++) {
      const a0 = (k / 7) * TAU + r * 0.4 + f.t * 0.05 * (r % 2 ? 1 : -1), size = 0.5 + r * 0.15 + 0.012 * Math.sin(f.t + r);
      const arc = Array.from({ length: 8 }, (_, i): [number, number] => [cx + Math.cos(a0 + i * 0.09) * cx * size, cy + Math.sin(a0 + i * 0.09) * cy * size]);
      brush(ctx, arc, r === 1 ? CREAM : GOLD, u * 0.012, flame * (0.75 - r * 0.18), f.t, k + r * 9);
    }
  }
  // Two moths that cannot stay away.
  for (const i of [0, 1]) {
    const a = f.t * (0.8 + i * 0.25) + i * 3, r = 0.52 + 0.17 * Math.sin(f.t * 0.9 + i * 2);
    const x = cx + Math.cos(a) * cx * r, y = cy + Math.sin(a * 1.2) * cy * r, flap = Math.abs(Math.sin(f.t * 13 + i));
    dab(ctx, x - u * 0.03, y, u * 0.045 * (0.35 + flap), u * 0.03, CREAM, 0.95, 0.5);
    dab(ctx, x + u * 0.03, y, u * 0.045 * (0.35 + flap), u * 0.03, CREAM, 0.95, -0.5);
  }
  visitors(ctx, f);
};
const wreath: Effect = (ctx, w, h, f) => {
  const cx = w / 2, cy = h / 2, u = Math.min(cx, cy), warm = warmth(f), n = 30;
  glow(ctx, cx, cy, cx * 1.2, [150, 150, 70], 0.4 + warm * 0.4, cy * 1.2);
  glow(ctx, cx, cy, cx * 0.7, HONEY, 0.3 + warm * 0.45, cy * 0.7);
  const vine = Array.from({ length: 49 }, (_, i): [number, number] => {
    const a = (i / 48) * TAU, r = 0.74 + 0.03 * Math.sin(a * 7 + f.t * 0.6);
    return [cx + Math.cos(a) * cx * r, cy + Math.sin(a) * cy * r];
  });
  brush(ctx, vine, [140, 100, 62], u * 0.026, 1, 0, 1);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + hash(i) * 0.12, r = 0.74 + 0.03 * Math.sin(a * 7 + f.t * 0.6), out = i % 2 ? 1 : -1;
    const grow = 0.6 + 0.4 * smooth(hash(i + 5) * 0.6, 0.4 + hash(i + 5) * 0.6, warm), len = u * (0.13 + hash(i + 9) * 0.06) * grow;
    const turn = a + (out > 0 ? 0.6 : Math.PI - 0.6) + Math.sin(f.t * 1.1 + i) * 0.13;
    const x = cx + Math.cos(a) * cx * r, y = cy + Math.sin(a) * cy * r;
    const color = [SAGE, OCHRE, [98, 142, 92], [172, 190, 110], CLAY][i % 5] as RGB;
    dab(ctx, x + Math.cos(turn) * len * 0.8, y + Math.sin(turn) * len * 0.8, len * 0.85, len * 0.36, color, 0.95, turn);
    brush(ctx, [[x, y], [x + Math.cos(turn) * len * 1.4, y + Math.sin(turn) * len * 1.4]], mix(color, CREAM, 0.4), u * 0.007, 0.7, 0, i);
  }
  visitors(ctx, f);
};
/** Lamps glow; a spotlight named after a plant (or every second one) grows leaves. */
export const nubesSpotlight: EffectFactory = () => (ctx, w, h, f) =>
  (PLANT.test(f.room.self.name) || f.index % 2 === 1 ? wreath : lamp)(ctx, w, h, f);
