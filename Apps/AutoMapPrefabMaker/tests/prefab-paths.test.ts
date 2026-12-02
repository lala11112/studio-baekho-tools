import assert from 'node:assert/strict';
import test from 'node:test';
import { followMovedPrefabs } from '../src/shared/prefab-paths';
import { DEFAULT_WALL_SETTINGS, defaultWallMount, placeWallMounts, wallMountIssues } from '../src/shared/wall-mounts';
import type { AssetBinding, GridMap, PrefabAsset } from '../src/shared/types';

const v = (x: number, y: number, z: number) => ({ x, y, z });
function room(): GridMap { return { version: 5, name: 'Moved prefabs', width: 8, height: 8, cellSize: 2, maxStepHeight: .4, rows: ['########', '#......#', '#......#', '#......#', '#......#', '#......#', '#......#', '########'], elevations: Array.from({ length: 8 }, () => Array(8).fill(0)), ramps: [], connections: [], assetOverrides: [], headroom: 2 }; }
function sconce(): AssetBinding {
  const b: AssetBinding = { id: 'sconce', label: '벽등', role: 'light', prefabGuid: 'A'.repeat(32), prefabPath: 'Assets/Old/Sconce.prefab', scale: v(1, 1, 1), offset: v(0, 0, 0), rotationY: 0, bounds: { center: v(0, 0, .1), size: v(.4, .3, .2) } };
  b.wallMount = { ...defaultWallMount(b), spacing: .05, heightMode: 'top', height: .5 }; return b;
}
const floor: AssetBinding = { id: 'floor', label: '바닥', role: 'floor', prefabGuid: 'b'.repeat(32), prefabPath: 'Assets/Floor.prefab', scale: v(1, 1, 1), offset: v(0, 0, 0), rotationY: 0 };
const scan = (sconcePath: string): PrefabAsset[] => [{ name: 'Sconce', path: sconcePath, guid: 'a'.repeat(32) }, { name: 'Floor', path: 'Assets/Floor.prefab', guid: 'b'.repeat(32) }];

test('a prefab moved in Unity keeps its registration and the wall pieces placed from it', () => {
  const bindings = [sconce(), floor];
  const map = placeWallMounts(room(), { ...DEFAULT_WALL_SETTINGS, enabled: true, density: 100, runs: false }, bindings).map;
  assert.ok(map.fixtures!.length > 3 && map.fixtures!.every(f => f.wall?.bindingReference?.prefabPath === 'Assets/Old/Sconce.prefab'));
  const before = structuredClone({ map, bindings });

  // Unity moved the prefab: the path no longer matches what was placed.
  const moved = [{ ...bindings[0], prefabPath: 'Assets/New/Sconce.prefab' }, floor];
  assert.ok(wallMountIssues(map, moved).some(issue => issue.severity === 'error'), 'the old way this broke every placed piece');

  const result = followMovedPrefabs(map, bindings, scan('Assets/New/Sconce.prefab'));
  assert.deepEqual(result.moved, ['벽등']);
  assert.equal(result.bindings[0].prefabPath, 'Assets/New/Sconce.prefab'); assert.equal(result.bindings[1], floor, 'others are untouched');
  assert.ok(result.map.fixtures!.every(f => f.wall!.bindingReference!.prefabPath === 'Assets/New/Sconce.prefab'));
  assert.deepEqual(wallMountIssues(result.map, result.bindings).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual({ map, bindings }, before, 'the input is not changed');
});

test('nothing changes when no prefab moved, one is missing from the scan or it is a preview placeholder', () => {
  const bindings = [sconce(), floor, { ...floor, id: 'placeholder', prefabGuid: '', prefabPath: '' }], map = room();
  const same = followMovedPrefabs(map, bindings, scan('Assets/Old/Sconce.prefab'));
  assert.deepEqual(same.moved, []); assert.equal(same.map, map); assert.deepEqual(same.bindings, bindings);
  const missing = followMovedPrefabs(map, bindings, [{ name: 'Floor', path: 'Assets/Floor.prefab', guid: 'b'.repeat(32) }]);
  assert.deepEqual(missing.moved, []); assert.equal(missing.bindings[0].prefabPath, 'Assets/Old/Sconce.prefab', 'a missing prefab still needs a new connection');
});
