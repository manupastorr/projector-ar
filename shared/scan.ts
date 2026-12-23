import { parseSurfaces, type Layout, type Point, type Surface } from './model.js';

/** What the projector shows while a phone scans the room. Never saved to disk. */
export type Scan =
  | { phase: 'markers'; lit: boolean }
  | { phase: 'edit'; surfaces: Surface[]; keepOld: boolean; selectedId: string | null };

/** Marker centres on the stage (0..1), clockwise from top-left. Marker n carries n dots. */
export const MARKER_CENTERS: readonly Point[] = [
  { x: 0.12, y: 0.17 }, { x: 0.88, y: 0.17 }, { x: 0.88, y: 0.83 }, { x: 0.12, y: 0.83 },
];
/** Marker side as a share of the shorter picture side. */
export const MARKER_SIZE = 0.18;
/** All in marker sides: a white frame, a black margin around it, and white dots inside. */
export const MARKER_FRAME = 0.15;
export const MARKER_MARGIN = 0.16;
export const DOT_RADIUS = 0.095;
const D = 0.165;
/** Dot centres from the marker middle. The count alone names a marker, so rotation does not matter. */
export const MARKER_DOTS: readonly (readonly (readonly [number, number])[])[] = [
  [[0, 0]],
  [[-D, 0], [D, 0]],
  [[0, -D], [-D, D * 0.8], [D, D * 0.8]],
  [[-D, -D], [D, -D], [D, D], [-D, D]],
];
/** Grey level around the markers when the projector also lights the room. */
export const LIT_LEVEL = 190;

export function parseScan(raw: unknown): Scan {
  const r = raw as Record<string, unknown> | null;
  if (r?.phase === 'markers') return { phase: 'markers', lit: r.lit === true };
  if (r?.phase === 'edit') {
    return {
      phase: 'edit', surfaces: parseSurfaces(r.surfaces), keepOld: r.keepOld === true,
      selectedId: typeof r.selectedId === 'string' ? r.selectedId : null,
    };
  }
  throw new Error('Unknown scan step');
}

/** Surfaces after a scan. New walls cover old walls but stay behind the other old shapes; the rest goes on top. */
export function mergeScan(layout: Layout, surfaces: Surface[], keepOld: boolean): Surface[] {
  const old = keepOld ? layout.surfaces : [];
  const behind = old.findLastIndex((s) => s.role === 'wall') + 1;
  return [
    ...old.slice(0, behind), ...surfaces.filter((s) => s.role === 'wall'),
    ...old.slice(behind), ...surfaces.filter((s) => s.role !== 'wall'),
  ];
}
