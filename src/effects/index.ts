import { ROLES, SCENES, type EffectId, type Role, type Surface } from '../../shared/model';
import { altbauDrawer, altbauFurniture, altbauSpotlight, altbauWall } from './altbau';
import { analogDrawer, analogFurniture, analogSpotlight, analogWall } from './analog';
import { bassDrawer, bassFurniture, bassSpotlight, bassWall } from './bass';
import { nubesDrawer, nubesFurniture, nubesSpotlight, nubesWall } from './nubes';
import { starryDrawer, starryFurniture, starrySpotlight, starryWall } from './starry';
import type { EffectFactory } from './types';

/** Focus chart: edges, centre and grid show warp errors at a glance. */
const testPattern: EffectFactory = () => (ctx, w, h) => {
  const lw = Math.max(1, Math.min(w, h) * 0.006);
  ctx.lineWidth = lw;
  ctx.strokeStyle = 'rgba(255,255,255,.45)';
  for (let i = 1; i < 8; i++) {
    ctx.strokeRect(0, (h * i) / 8, w, 0);
    ctx.strokeRect((w * i) / 8, 0, 0, h);
  }
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = lw * 2;
  ctx.strokeRect(lw, lw, w - lw * 2, h - lw * 2);
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(w, h);
  ctx.moveTo(w, 0); ctx.lineTo(0, h);
  ctx.moveTo(w * 0.75, h / 2);
  ctx.ellipse(w / 2, h / 2, w * 0.25, h * 0.25, 0, 0, Math.PI * 2);
  ctx.stroke();
};
const white: EffectFactory = () => (ctx, w, h) => {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
};
const off: EffectFactory = () => () => {};

export const EFFECTS: Record<EffectId, EffectFactory> = {
  'starry-wall': starryWall, 'starry-drawer': starryDrawer, 'starry-furniture': starryFurniture, 'starry-spotlight': starrySpotlight,
  'bass-wall': bassWall, 'bass-drawer': bassDrawer, 'bass-furniture': bassFurniture, 'bass-spotlight': bassSpotlight,
  'analog-wall': analogWall, 'analog-drawer': analogDrawer, 'analog-furniture': analogFurniture, 'analog-spotlight': analogSpotlight,
  'altbau-wall': altbauWall, 'altbau-drawer': altbauDrawer, 'altbau-furniture': altbauFurniture, 'altbau-spotlight': altbauSpotlight,
  'nubes-wall': nubesWall, 'nubes-drawer': nubesDrawer, 'nubes-furniture': nubesFurniture, 'nubes-spotlight': nubesSpotlight,
  test: testPattern, white, off,
};

const NAMES: Record<EffectId, string> = {
  'starry-wall': 'Night sky and drop', 'starry-drawer': 'Neon outlines', 'starry-furniture': 'Glowing water', 'starry-spotlight': 'Breathing rings',
  'bass-wall': 'Yo! and BASS', 'bass-drawer': 'Speaker cones', 'bass-furniture': 'Crown face', 'bass-spotlight': 'Club beams',
  'analog-wall': 'Rainbow and vortex', 'analog-drawer': 'VU meters', 'analog-furniture': 'Contour stripes', 'analog-spotlight': 'Tungsten spot',
  'altbau-wall': 'Brick light', 'altbau-drawer': 'Brass hairlines', 'altbau-furniture': 'Aurora ribbons', 'altbau-spotlight': 'Gallery spot',
  'nubes-wall': 'Evening with clouds', 'nubes-drawer': 'Keepsake drawers', 'nubes-furniture': 'Knitted blanket', 'nubes-spotlight': 'Candle or leaves',
  test: 'Test pattern', white: 'Plain white', off: 'Off (black)',
};
export const EFFECT_GROUPS: { label: string; options: { id: EffectId; name: string }[] }[] = [
  ...SCENES.map((s) => ({
    label: s.name,
    options: ROLES.map((r: Role) => ({ id: `${s.id}-${r}` as const, name: NAMES[`${s.id}-${r}`] })),
  })),
  { label: 'Tools', options: (['test', 'white', 'off'] as const).map((id) => ({ id, name: NAMES[id] })) },
];

export const effectFor = (s: Surface, scene: number): EffectId =>
  s.effect === 'auto' ? `${SCENES[scene].id}-${s.role}` : s.effect;
