/** Data model shared by the server, the projector and the phone remote. */
import type { Scan } from './scan.js';

export const SCENES = [
  { id: 'starry', name: 'Starry Drop', blurb: 'Night sky, a falling drop, neon drawers' },
  { id: 'bass', name: 'BASS Club', blurb: 'Neon graffiti, lightning, speaker cones' },
  { id: 'analog', name: 'Analog Studio', blurb: 'Rainbow arch, vortex, VU meters' },
  { id: 'altbau', name: 'Altbau Glow', blurb: 'Warm brick light for quiet evenings' },
  { id: 'nubes', name: 'Nubes', blurb: 'Clouds, a tree, and two little friends at home' },
] as const;
export type SceneId = (typeof SCENES)[number]['id'];

export const ROLES = ['wall', 'drawer', 'furniture', 'spotlight'] as const;
export type Role = (typeof ROLES)[number];

export const UTILITY_EFFECTS = ['test', 'white', 'off'] as const;
export type EffectId = `${SceneId}-${Role}` | (typeof UTILITY_EFFECTS)[number];
export const EFFECT_IDS: EffectId[] = [
  ...SCENES.flatMap((s) => ROLES.map((r): EffectId => `${s.id}-${r}`)),
  ...UTILITY_EFFECTS,
];

/** Stage position; 0..1 spans the projector viewport. */
export interface Point { x: number; y: number }

interface SurfaceBase {
  id: string;
  name: string;
  role: Role;
  /** Position within a set (drawers 0..3); shifts colour and phase. */
  index: number;
  /** `auto` follows the current scene. */
  effect: EffectId | 'auto';
  visible: boolean;
}
export interface QuadSurface extends SurfaceBase {
  kind: 'quad';
  /** Top-left, top-right, bottom-right, bottom-left. */
  corners: [Point, Point, Point, Point];
}
export interface SpotSurface extends SurfaceBase {
  kind: 'spot';
  center: Point;
  /** Both radii are fractions of the viewport HEIGHT, so equal values stay round. */
  rx: number;
  ry: number;
}
export type Surface = QuadSurface | SpotSurface;

export interface Preset { name: string; surfaces: Surface[] }
export interface Layout {
  version: 1;
  updatedAt: number;
  showGrid: boolean;
  showLabels: boolean;
  snap: boolean;
  /** Paint order: last is on top. */
  surfaces: Surface[];
  presets: Preset[];
}

export interface Settings {
  scene: number;
  playing: boolean;
  blackout: boolean;
  calibration: boolean;
  vortex: boolean;
  brightness: number;
  /** Loudness of a scene's own soundtrack. */
  volume: number;
  audioMode: 'demo' | 'mic';
  bpm: number;
  sensitivity: number;
}
/** `absent`: this page may never use a mic, because it was not opened on localhost. */
export type MicStatus = 'off' | 'absent' | 'pending' | 'live' | 'error';
export interface StudioState extends Settings {
  /** Goes up by one per splash; clients react to the change. */
  splashId: number;
  micStatus: MicStatus;
}

export const DEFAULT_STATE: StudioState = {
  scene: 0, playing: true, blackout: false, calibration: false, vortex: true,
  brightness: 100, volume: 60, audioMode: 'demo', bpm: 118, sensitivity: 50, splashId: 0, micStatus: 'off',
};

type ToggleKey = 'playing' | 'blackout' | 'calibration' | 'vortex';
export type Action =
  | { type: 'patch'; patch: Partial<Settings> }
  | { type: 'step'; dir: 1 | -1 }
  | { type: 'toggle'; key: ToggleKey }
  | { type: 'splash' };

/** What the music is doing right now; all but `beats` run 0..1. */
export interface AudioFrame {
  bass: number;
  mid: number;
  treble: number;
  /** Jumps to 1 on each beat, then decays. */
  beat: number;
  /** Number of beats so far. */
  beats: number;
}
/** Null when the data is not a usable frame. */
export function parseAudio(raw: unknown): AudioFrame | null {
  if (!isObject(raw)) return null;
  const bass = num(raw.bass, 0, 1), mid = num(raw.mid, 0, 1), treble = num(raw.treble, 0, 1), beat = num(raw.beat, 0, 1), beats = num(raw.beats, 0, 1e9);
  if (bass === undefined || mid === undefined || treble === undefined || beat === undefined || beats === undefined) return null;
  return { bass, mid, treble, beat, beats };
}

/** One open projector page. */
export interface View {
  w: number;
  h: number;
  label: string;
  /** The browser wants a click on that page before it plays sound. */
  soundBlocked?: boolean;
}
export interface Peers { projectors: number; remotes: number; views: View[] }
export type ClientMessage =
  | { type: 'hello'; role: 'projector' | 'remote' }
  | { type: 'ping' }
  | { type: 'action'; action: Action }
  | { type: 'mic'; status: MicStatus }
  /** Sent by the page that has the mic, for screens that may not use one. */
  | { type: 'audio'; frame: AudioFrame }
  | { type: 'view'; w: number; h: number; soundBlocked?: boolean }
  | { type: 'scan'; scan: Scan | null }
  | { type: 'layout'; layout: Layout };
export type ServerMessage =
  | { type: 'init'; state: StudioState; layout: Layout; peers: Peers; scan: Scan | null }
  | { type: 'pong' }
  | { type: 'audio'; frame: AudioFrame }
  | { type: 'state'; state: StudioState }
  | { type: 'peers'; peers: Peers }
  | { type: 'scan'; scan: Scan | null }
  | { type: 'layout'; layout: Layout };

export interface ServerInfo {
  port: number;
  lanIp: string | null;
  projectorUrl: string;
  remoteUrl: string;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : undefined;

function cleanPatch(raw: unknown): Partial<Settings> {
  if (!isObject(raw)) return {};
  const out: Partial<Settings> = {};
  for (const key of ['playing', 'blackout', 'calibration', 'vortex'] as const) {
    const v = raw[key];
    if (typeof v === 'boolean') out[key] = v;
  }
  const scene = num(raw.scene, 0, SCENES.length - 1);
  if (scene !== undefined) out.scene = Math.round(scene);
  const brightness = num(raw.brightness, 0, 100);
  if (brightness !== undefined) out.brightness = brightness;
  const volume = num(raw.volume, 0, 100);
  if (volume !== undefined) out.volume = volume;
  const bpm = num(raw.bpm, 60, 180);
  if (bpm !== undefined) out.bpm = bpm;
  const sensitivity = num(raw.sensitivity, 0, 100);
  if (sensitivity !== undefined) out.sensitivity = sensitivity;
  if (raw.audioMode === 'demo' || raw.audioMode === 'mic') out.audioMode = raw.audioMode;
  return out;
}

/** Applies an action. Safe on untrusted input: anything unknown leaves the state as it was. */
export function reduce(state: StudioState, action: Action): StudioState {
  if (!isObject(action)) return state;
  switch (action.type) {
    case 'patch':
      return { ...state, ...cleanPatch(action.patch) };
    case 'step': {
      const dir = action.dir === -1 ? -1 : 1;
      return { ...state, scene: (state.scene + dir + SCENES.length) % SCENES.length };
    }
    case 'toggle':
      return ['playing', 'blackout', 'calibration', 'vortex'].includes(action.key)
        ? { ...state, [action.key]: !state[action.key] }
        : state;
    case 'splash':
      // A splash nobody can see is useless, so it also resumes a paused show.
      return { ...state, splashId: state.splashId + 1, playing: true };
    default:
      return state;
  }
}

let idCounter = 0;
/** `crypto.randomUUID` is missing on plain-http LAN pages, so ids are home-made. */
export const newId = () =>
  `s${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const p = (x: number, y: number): Point => ({ x, y });
const base = (id: string, name: string, role: Role, index = 0) =>
  ({ id, name, role, index, effect: 'auto', visible: true }) as const;

function defaultSurfaces(): Surface[] {
  const drawers = [0, 1, 2, 3].map((i): Surface => {
    // A cabinet seen slightly from the right: its left edge is a bit shorter.
    const left = (t: number) => 0.2 + t * 0.73;
    const right = (t: number) => 0.17 + t * 0.79;
    const a = i / 4 + 0.008;
    const b = (i + 1) / 4 - 0.008;
    return {
      ...base(`drawer-${i}`, `Drawer ${i + 1}`, 'drawer', i), kind: 'quad',
      corners: [p(0.035, left(a)), p(0.275, right(a)), p(0.275, right(b)), p(0.035, left(b))],
    };
  });
  return [
    { ...base('wall', 'Wall backdrop', 'wall'), kind: 'quad',
      corners: [p(0.31, 0.04), p(0.975, 0.03), p(0.965, 0.63), p(0.315, 0.64)] },
    ...drawers,
    { ...base('chair', 'Chair', 'furniture'), kind: 'quad',
      corners: [p(0.55, 0.69), p(0.8, 0.675), p(0.815, 0.965), p(0.54, 0.955)] },
    { ...base('spot-0', 'Lamp spotlight', 'spotlight', 0), kind: 'spot', center: p(0.425, 0.82), rx: 0.13, ry: 0.13 },
    { ...base('spot-1', 'Plant spotlight', 'spotlight', 1), kind: 'spot', center: p(0.9, 0.82), rx: 0.12, ry: 0.12 },
  ];
}

export const createDefaultLayout = (): Layout => ({
  version: 1, updatedAt: 0, showGrid: true, showLabels: true, snap: true,
  surfaces: defaultSurfaces(), presets: [],
});

const cleanPoint = (raw: unknown): Point | null => {
  if (!isObject(raw)) return null;
  const x = num(raw.x, -1, 2);
  const y = num(raw.y, -1, 2);
  return x === undefined || y === undefined ? null : { x, y };
};
const text = (v: unknown, fallback: string) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : fallback;

export function parseSurfaces(raw: unknown): Surface[] {
  if (!Array.isArray(raw)) throw new Error('Layout has no "surfaces" list');
  if (raw.length > 64) throw new Error('Layout has more than 64 surfaces');
  const seen = new Set<string>();
  return raw.map((s: unknown, i): Surface => {
    if (!isObject(s)) throw new Error(`Surface ${i + 1} is not an object`);
    let id = text(s.id, newId());
    if (seen.has(id)) id = newId();
    seen.add(id);
    const common = {
      id,
      name: text(s.name, `Surface ${i + 1}`),
      role: ROLES.find((r) => r === s.role) ?? (s.kind === 'spot' ? 'spotlight' : 'wall'),
      index: Math.round(num(s.index, 0, 99) ?? 0),
      effect: EFFECT_IDS.find((e) => e === s.effect) ?? 'auto',
      visible: s.visible !== false,
    } as const;
    if (s.kind === 'spot') {
      const center = cleanPoint(s.center);
      const rx = num(s.rx, 0.005, 2);
      const ry = num(s.ry, 0.005, 2);
      if (!center || rx === undefined || ry === undefined) throw new Error(`Surface ${i + 1} has a bad circle`);
      return { ...common, kind: 'spot', center, rx, ry };
    }
    const corners = s.kind === 'quad' && Array.isArray(s.corners) ? s.corners.map(cleanPoint) : [];
    const [a, b, c, d] = corners;
    if (corners.length !== 4 || !a || !b || !c || !d) throw new Error(`Surface ${i + 1} needs 4 valid corners`);
    return { ...common, kind: 'quad', corners: [a, b, c, d] };
  });
}

/** Validates an untrusted layout (disk, import, network). Throws a readable error when unusable. */
export function parseLayout(raw: unknown): Layout {
  if (!isObject(raw)) throw new Error('Layout is not a JSON object');
  const presets = Array.isArray(raw.presets) ? raw.presets.slice(0, 30) : [];
  return {
    version: 1,
    updatedAt: num(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER) ?? 0,
    showGrid: raw.showGrid !== false,
    showLabels: raw.showLabels !== false,
    snap: raw.snap !== false,
    surfaces: parseSurfaces(raw.surfaces),
    presets: presets.filter(isObject).map((x, i) => ({
      name: text(x.name, `Preset ${i + 1}`), surfaces: parseSurfaces(x.surfaces),
    })),
  };
}
