import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { LayoutStore } from '../server/store';
import { createDefaultLayout, parseLayout } from '../shared/model';

test('the first scan save backs up the room file byte for byte, later ones leave the backup alone', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'projector-ar-'));
  try {
    const file = path.join(dir, 'room.json'), backup = `${file}.before-scan`;
    const original = JSON.stringify({ ...createDefaultLayout(), updatedAt: 5, showGrid: false });
    writeFileSync(file, original);
    const store = new LayoutStore(file);
    const [first, second] = store.layout.surfaces;
    store.saveScan({ ...store.layout, surfaces: [first] });
    store.saveScan({ ...store.layout, surfaces: [second] });
    assert.equal(readFileSync(backup, 'utf8'), original);
    assert.deepEqual(parseLayout(JSON.parse(readFileSync(file, 'utf8'))).surfaces, [second]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('a failed scan save keeps the old room', () => {
  const store = new LayoutStore(path.join(tmpdir(), 'projector-ar-missing-folder', 'room.json'));
  const old = store.layout;
  assert.throws(() => store.saveScan({ ...old, surfaces: [] }));
  assert.equal(store.layout, old);
  assert.equal(existsSync(path.join(tmpdir(), 'projector-ar-missing-folder')), false);
});
