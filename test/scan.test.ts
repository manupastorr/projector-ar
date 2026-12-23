import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Point } from '../shared/model';
import { DOT_RADIUS, LIT_LEVEL, MARKER_CENTERS, MARKER_DOTS, MARKER_FRAME, MARKER_MARGIN, MARKER_SIZE } from '../shared/scan';
import type { Quad } from '../src/projector/geometry';
import { fromPoints, invert, project, type Mat3 } from '../src/scan/homography';
import { arrangeMarkers, detectMarkers } from '../src/scan/markers';
import { findObjects, objectsAt, topSuggestions } from '../src/scan/objects';
import { orderCorners, type Photo } from '../src/scan/raster';

const stage = { w: 1778, h: 1000 };
const size = MARKER_SIZE * 1000;
const drawer: Point[] = [{ x: 420, y: 520 }, { x: 800, y: 535 }, { x: 795, y: 690 }, { x: 415, y: 670 }];
const lamp = { x: 1180, y: 560, r: 115 };
const inPoly = (p: Point, q: Point[]) => q.every((a, i) => { const b = q[(i + 1) % 4]; return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= 0; });

/** Light coming back from the wall at a stage position. */
function wall(p: Point, lit: boolean, hidden: number): number {
  let light = lit ? LIT_LEVEL : 0;
  if (p.x < 0 || p.y < 0 || p.x > stage.w || p.y > stage.h) light = 0;
  MARKER_CENTERS.forEach((c, n) => {
    if (n === hidden) return;
    const x = (p.x - c.x * stage.w) / size, y = (p.y - c.y * stage.h) / size, r = Math.max(Math.abs(x), Math.abs(y));
    if (r < 0.5 + MARKER_MARGIN) light = 0;
    if ((r < 0.5 && r > 0.5 - MARKER_FRAME) || MARKER_DOTS[n].some(([dx, dy]) => Math.hypot(x - dx, y - dy) < DOT_RADIUS)) light = 255;
  });
  const paint = inPoly(p, drawer) ? 0.35 : Math.hypot(p.x - lamp.x, p.y - lamp.y) < lamp.r ? 1 : 0.65;
  return 12 + paint * (light * 0.8 + (lit ? 10 : 45));
}
/** Camera picture with uneven light, soft focus and noise. */
function shoot(view: Mat3, lit: boolean, hidden = -1, w = 1200, h = 900): Photo {
  const back = invert(view), data = new Uint8ClampedArray(w * h * 4);
  let seed = 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (const [dx, dy] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]) v += wall(project(back, { x: x + dx, y: y + dy }), lit, hidden) / 4;
      seed = (seed * 48271) % 2147483647;
      v = v * (0.8 + (0.3 * x) / w) + ((seed / 2147483647) - 0.5) * 14;
      const i = (y * w + x) * 4;
      data[i] = v; data[i + 1] = v * 0.96; data[i + 2] = v * 0.88; data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}
const stageQuad: Quad = [{ x: 0, y: 0 }, { x: stage.w, y: 0 }, { x: stage.w, y: stage.h }, { x: 0, y: stage.h }];
const markers = MARKER_CENTERS.map((c) => ({ x: c.x * stage.w, y: c.y * stage.h })) as unknown as Quad;
const view = (q: Quad) => fromPoints(stageQuad, q)!;
const straight = view([{ x: 130, y: 160 }, { x: 1080, y: 120 }, { x: 1110, y: 740 }, { x: 95, y: 700 }]);
const worst = (a: readonly Point[], b: readonly Point[]) => Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));

const views: [string, Mat3, boolean][] = [
  ['dark room, bright markers', straight, false],
  ['projector lights the room', straight, true],
  ['strong side angle', view([{ x: 200, y: 80 }, { x: 1060, y: 230 }, { x: 1080, y: 690 }, { x: 180, y: 840 }]), true],
  ['phone turned a quarter', view([{ x: 930, y: 40 }, { x: 960, y: 860 }, { x: 470, y: 850 }, { x: 500, y: 60 }]), true],
];
for (const [name, warp, lit] of views) {
  test(`markers give back the known warp: ${name}`, () => {
    const found = detectMarkers(shoot(warp, lit));
    assert.ok(found.every((p) => p), `found ${found.filter(Boolean).length} of 4`);
    const centers = found as Point[];
    assert.ok(worst(centers, markers.map((m) => project(warp, m))) < 1, 'marker centres are within 1 photo pixel');
    const toStage = fromPoints(centers as unknown as Quad, markers)!;
    const probes = [...stageQuad, { x: 900, y: 500 }];
    const error = worst(probes.map((p) => project(toStage, project(warp, p))), probes);
    assert.ok(error < 5, `picture corners are off by ${error.toFixed(1)} of 1778`);
  });
}

test('a hidden marker is reported as missing, not guessed', () => {
  const found = detectMarkers(shoot(straight, true, 2));
  assert.deepEqual(found.map(Boolean), [true, true, false, true]);
});
// Marker corners from a real phone photo, in 1600 x 900 photo pixels.
// The bottom-left marker lies on a couch, nearer than the wall. Tapped like text: left, right, left, right.
const couch: Point[] = [{ x: 358, y: 245 }, { x: 1138, y: 256 }, { x: 427, y: 669 }, { x: 1133, y: 610 }];
const none = [false, false, false, false];
test('real room: markers tapped in reading order give a working warp', () => {
  assert.equal(fromPoints(couch as unknown as Quad, markers), null, 'raw tap order crosses over: the reported bug');
  const [tl, tr, bl, br] = couch;
  const arranged = arrangeMarkers(couch, none);
  assert.deepEqual(arranged, [tl, tr, br, bl]);
  const warp = fromPoints(arranged as unknown as Quad, markers);
  assert.ok(warp);
  assert.ok(worst(arranged.map((p) => project(warp, p)), markers) < 1e-6);
  const middle = project(warp, { x: 764, y: 445 });
  assert.ok(Math.abs(middle.x - 889) < 90 && Math.abs(middle.y - 500) < 90, JSON.stringify(middle));
});
test('all 24 tap orders give the same frame', () => {
  const orders = (list: Point[]): Point[][] => (list.length ? list.flatMap((p) => orders(list.filter((q) => q !== p)).map((o) => [p, ...o])) : [[]]);
  const all = orders(couch);
  assert.equal(all.length, 24);
  for (const o of all) assert.deepEqual(arrangeMarkers(o, none), arrangeMarkers(couch, none));
});
test('markers read from the photo outrank position, for turned and mirrored pictures', () => {
  const [tl, tr, bl, br] = couch;
  const turned = [tr, br, bl, tl], mirrored = [tr, tl, bl, br];
  assert.deepEqual(arrangeMarkers(turned, [true, true, true, true]), turned);
  assert.deepEqual(arrangeMarkers(mirrored, [true, true, true, true]), mirrored);
  // Only the first was read; the other three were tapped in a mixed-up order.
  assert.deepEqual(arrangeMarkers([tr, tl, br, bl], [true, false, false, false]), turned);
});

test('a room without markers gives none', () => {
  const data = new Uint8ClampedArray(400 * 300 * 4).map((_, i) => 90 + ((i * 7919) % 41));
  assert.deepEqual(detectMarkers({ width: 400, height: 300, data }), [null, null, null, null]);
});

test('a drawer and a lamp are suggested with small errors', () => {
  const photo = shoot(straight, true);
  const all = findObjects(photo, fromPoints(detectMarkers(photo) as unknown as Quad, markers)!, stage);
  const top = topSuggestions(all);
  const box = top.find((c) => c.kind === 'quad' && worst(c.corners, drawer) < 12);
  assert.ok(box, `drawer missing in ${JSON.stringify(top)}`);
  const round = top.find((c) => c.kind === 'spot');
  assert.ok(round?.kind === 'spot');
  assert.ok(Math.hypot(round.center.x - lamp.x, round.center.y - lamp.y) < 6 && Math.abs(round.rx - lamp.r) < 8 && Math.abs(round.ry - lamp.r) < 8, JSON.stringify(round));
  assert.equal(objectsAt(all, { x: 600, y: 600 })[0]?.kind, 'quad');
  assert.equal(objectsAt(all, lamp)[0]?.kind, 'spot');
  assert.ok(top.length <= 4, `too many false suggestions: ${top.length}`);
});

test('homography inverts, and folded points are refused', () => {
  const there = fromPoints(stageQuad, [{ x: 10, y: 20 }, { x: 500, y: 60 }, { x: 460, y: 390 }, { x: 40, y: 300 }])!;
  const p = project(invert(there), project(there, { x: 333, y: 222 }));
  assert.ok(Math.hypot(p.x - 333, p.y - 222) < 1e-6);
  assert.equal(fromPoints([stageQuad[0], stageQuad[2], stageQuad[1], stageQuad[3]], stageQuad), null);
});
test('corners tapped in any order come out clockwise from top-left', () => {
  assert.deepEqual(orderCorners([drawer[2], drawer[0], drawer[3], drawer[1]]), drawer);
});
