import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AudioEngine } from '../src/audio/engine';
import { DEFAULT_STATE, SCENES, createDefaultLayout, parseAudio, parseLayout, reduce, type Action } from '../shared/model';
import { applyHomography, isConvex, movePart, quadPixels, snapPoint, solveHomography, toMatrix3d, type Quad } from '../src/projector/geometry';

const view = { w: 1920, h: 1080 };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test('homography maps every rectangle corner exactly onto the quad', () => {
  const quads: Quad[] = [
    [{ x: 10, y: 20 }, { x: 510, y: 60 }, { x: 460, y: 390 }, { x: 40, y: 300 }],
    [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }],
    [{ x: 500, y: 0 }, { x: 0, y: 30 }, { x: 10, y: 400 }, { x: 480, y: 300 }],
  ];
  for (const q of quads) {
    const m = solveHomography(300, 200, q)!;
    [[0, 0], [300, 0], [300, 200], [0, 200]].forEach(([x, y], i) => {
      const p = applyHomography(m, x, y);
      near(p.x, q[i].x);
      near(p.y, q[i].y);
    });
  }
});

test('shapes that cannot be warped are refused', () => {
  const folded: Quad = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }];
  assert.equal(isConvex(folded), false);
  assert.equal(solveHomography(100, 100, folded), null);
  const wall = createDefaultLayout().surfaces[0];
  assert.equal(movePart(wall, 0, 1800, 1000, view), wall);
});

test('matrix3d has 16 finite numbers', () => {
  const s = createDefaultLayout().surfaces[1];
  assert.equal(s.kind, 'quad');
  if (s.kind !== 'quad') return;
  const css = toMatrix3d(solveHomography(400, 200, quadPixels(s, view))!);
  const nums = css.slice(9, -1).split(',').map(Number);
  assert.equal(nums.length, 16);
  assert.ok(nums.every(Number.isFinite));
});

test('a nudge moves one corner by whole pixels', () => {
  const wall = createDefaultLayout().surfaces[0];
  const moved = movePart(wall, 2, 1, -10, view);
  assert.ok(wall.kind === 'quad' && moved.kind === 'quad');
  const a = quadPixels(wall, view), b = quadPixels(moved, view);
  near(b[2].x - a[2].x, 1);
  near(b[2].y - a[2].y, -10);
  near(b[0].x, a[0].x);
});

test('snapping prefers a neighbour corner over the grid', () => {
  assert.deepEqual(snapPoint({ x: 103, y: 98 }, [{ x: 100, y: 95 }]), { x: 100, y: 95 });
  assert.deepEqual(snapPoint({ x: 122, y: 60 }, []), { x: 120, y: 60 });
});

test('starter room has the promised surfaces', () => {
  const roles = createDefaultLayout().surfaces.map((s) => s.role);
  assert.deepEqual(roles, ['wall', 'drawer', 'drawer', 'drawer', 'drawer', 'furniture', 'spotlight', 'spotlight']);
});

test('layouts survive a JSON round trip and garbage is rejected', () => {
  const layout = createDefaultLayout();
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(layout))), layout);
  for (const bad of [null, [], {}, { surfaces: [{ kind: 'quad', corners: [] }] }, { surfaces: [{ kind: 'spot', center: { x: 'a', y: 0 } }] }]) {
    assert.throws(() => parseLayout(bad));
  }
});

test('actions clamp values, wrap scenes and ignore junk', () => {
  assert.equal(reduce(DEFAULT_STATE, { type: 'step', dir: -1 }).scene, SCENES.length - 1);
  assert.equal(reduce(DEFAULT_STATE, { type: 'patch', patch: { bpm: 999 } }).bpm, 180);
  assert.equal(reduce(DEFAULT_STATE, { type: 'patch', patch: { volume: -5 } }).volume, 0);
  const splash = reduce({ ...DEFAULT_STATE, playing: false }, { type: 'splash' });
  assert.deepEqual([splash.splashId, splash.playing], [1, true]);
  assert.equal(reduce(DEFAULT_STATE, { type: 'toggle', key: 'splashId' } as unknown as Action), DEFAULT_STATE);
});

test('a screen without a mic follows the music another page hears', () => {
  const engine = new AudioEngine(), s = { audioMode: 'mic', bpm: 118, sensitivity: 50 } as const;
  engine.receive({ bass: 0.9, mid: 0.2, treble: 0, beat: 1, beats: 7 });
  for (let i = 0; i < 30; i++) engine.update(1 / 60, s);
  assert.ok(Math.abs(engine.frame.bass - 0.9) < 0.01 && engine.frame.treble < 0.01);
  assert.equal(engine.frame.beats, 7);
  engine.update(1 / 60, { ...s, audioMode: 'demo' });
  assert.notEqual(engine.frame.mid, 0.2);
  assert.equal(parseAudio({ bass: 'loud' }), null);
  assert.equal(parseAudio({ bass: 9, mid: 0, treble: 0, beat: 0, beats: 1 })?.bass, 1);
});
