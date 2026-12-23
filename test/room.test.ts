import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultLayout, type Surface } from '../shared/model';
import { mergeScan } from '../shared/scan';
import { quadPixels } from '../src/projector/geometry';
import { ShowClock } from '../src/effects/runner';
import { STOP_SECONDS, createRoom, pointOn, stopsOf, walkAt, warmthOf } from '../src/effects/room';
import { project } from '../src/scan/homography';

const stage = { w: 1920, h: 1080 };
const surfaces = createDefaultLayout().surfaces;
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);

test('every surface maps the shared stage onto its own canvas', () => {
  const [wall] = surfaces;
  assert.ok(wall.kind === 'quad');
  const { toCanvas } = createRoom(surfaces, wall, stage, { w: 800, h: 400 });
  const ends = quadPixels(wall, stage).map((p) => project(toCanvas, p));
  [[0, 0], [800, 0], [800, 400], [0, 400]].forEach(([x, y], i) => { near(ends[i].x, x); near(ends[i].y, y); });
  const spot = surfaces.find((s) => s.kind === 'spot')!;
  const middle = project(createRoom(surfaces, spot, stage, { w: 100, h: 100 }).toCanvas, pointOn(spot, stage, 0.5, 0.5));
  near(middle.x, 50); near(middle.y, 50);
});

test('the walk visits every object, never jumps, and each one wakes up before the pair arrives', () => {
  const stops = stopsOf({ surfaces, stage }), loop = stops.length * STOP_SECONDS;
  assert.deepEqual(stops.map((s) => s.id), ['wall', 'drawer-0', 'drawer-1', 'drawer-2', 'drawer-3', 'chair', 'spot-0', 'spot-1']);
  stops.forEach((s, i) => {
    const w = walkAt(stops, i * STOP_SECONDS + 1, stage);
    assert.equal(w.stop, s.id);
    near(w.at.x, s.at.x);
    assert.ok(warmthOf(stops, s.id, i * STOP_SECONDS + loop) > 0.8, `${s.id} is asleep on arrival`);
    assert.ok(warmthOf(stops, s.id, i * STOP_SECONDS + loop / 2) < 0.05, `${s.id} never sleeps`);
  });
  for (let t = 0; t < loop * 2; t += 1 / 60) {
    const a = walkAt(stops, t, stage).at, b = walkAt(stops, t + 1 / 60, stage).at;
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 45, `jump at ${t}`);
  }
});

test('alone on one wall, the pair strolls between mate, hammock and dance floor', () => {
  const stops = stopsOf({ surfaces: [surfaces[0]], stage });
  assert.deepEqual(stops.map((s) => s.act), ['mate', 'kiss', 'dance']);
  assert.equal(warmthOf(stops, 'wall', 50), 1);
  const kiss = walkAt(stops, STOP_SECONDS + 3, stage);
  assert.equal(kiss.act, 'kiss');
  assert.ok(kiss.rest > 0.3 && kiss.rest < 0.6);
});

test('a room with one shape or none is fine', () => {
  const one = stopsOf({ surfaces: [surfaces[5]], stage });
  assert.equal(walkAt(one, 1234.5, stage).hop, 0);
  assert.equal(warmthOf(one, 'chair', 77), 1);
  assert.deepEqual(stopsOf({ surfaces: [], stage }), []);
});

test('a newly scanned wall goes behind the shapes that were already there', () => {
  const layout = { ...createDefaultLayout(), surfaces: [surfaces[5]] };
  const fresh: Surface[] = [surfaces[6], surfaces[0]];
  assert.deepEqual(mergeScan(layout, fresh, true).map((s) => s.id), ['wall', 'chair', 'spot-0']);
  const full = { ...layout, surfaces: [{ ...surfaces[0], id: 'old-wall' }, surfaces[5]] };
  assert.deepEqual(mergeScan(full, fresh, true).map((s) => s.id), ['old-wall', 'wall', 'chair', 'spot-0']);
  assert.deepEqual(mergeScan(layout, fresh, false).map((s) => s.id), ['wall', 'spot-0']);
});

test('only a new splash splashes, not a server restart', () => {
  const clock = new ShowClock();
  clock.tick(0.1, true, 5);
  assert.equal(clock.tick(0.1, true, 0).burst, 0);
  assert.ok(clock.tick(0.1, true, 1).burst > 0.5);
});
