import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoMap } from '../src/shared/map';
import { arrangeRooms } from '../src/shared/editing';
import { RUN_SPEED, stepWalker, WALK_SPEED, WalkWorld, type WalkInput, type WalkState } from '../src/shared/walk';
import type { GridMap } from '../src/shared/types';

const body = { radius: .4, height: 1.8 }, home = { position: { x: 0, y: 0, z: 0 }, rotationY: 0 };
/** 8x8 room of 2 m cells. Cell (x,row) center: x*2-7, 7-row*2. */
function room(rows = ['########', '#......#', '#......#', '#......#', '#......#', '#......#', '#......#', '########']): GridMap {
  return { version: 3, name: 'room', width: 8, height: 8, cellSize: 2, rows: [...rows], elevations: Array.from({ length: 8 }, () => Array(8).fill(0)), ramps: [], maxStepHeight: .4, connections: [], assetOverrides: [] };
}
const at = (x: number, row: number) => ({ x: x * 2 - 7, z: 7 - row * 2 });
const place = (world: WalkWorld, x: number, row: number): WalkState => { const state = world.spawn({ x, row }); assert.ok(state); const p = at(x, row); assert.equal(state!.x, p.x); assert.equal(state!.z, p.z); return state!; };
function walk(world: WalkWorld, state: WalkState, input: Partial<WalkInput>, seconds: number): WalkState {
  for (let t = 0; t < seconds - 1e-9; t += 1 / 60) state = stepWalker(world, state, { x: 0, z: 0, run: false, ...input }, 1 / 60);
  return state;
}

test('walking speed is in meters per second, diagonal is not faster, and walls stop the body at its radius', () => {
  const world = new WalkWorld([{ map: room(), transform: home }], body), start = place(world, 1, 3);
  assert.ok(Math.abs(walk(world, start, { x: 1 }, 1).x - start.x - WALK_SPEED) < .1);
  assert.ok(Math.abs(walk(world, start, { x: 1, run: true }, 1).x - start.x - RUN_SPEED) < .15);
  const diagonal = walk(world, start, { x: 1, z: 1 }, .5);
  assert.ok(Math.abs(Math.hypot(diagonal.x - start.x, diagonal.z - start.z) - WALK_SPEED / 2) < .1);
  const stopped = walk(world, start, { x: 1 }, 5);
  assert.ok(stopped.x <= 6 - body.radius + .01 && stopped.x > 6 - body.radius - .25, String(stopped.x)); assert.deepEqual(stopped.obstacle, { kind: 'wall' });
  const slide = walk(world, stopped, { x: 1, z: 1 }, .5);
  assert.ok(slide.z > stopped.z + 1, 'slides along the wall');
});

test('the map step limit decides which ledges can be climbed; any ledge can be dropped from', () => {
  for (const [height, climbs] of [[.4, true], [.6, false]] as const) {
    const map = room(); for (let row = 1; row < 7; row++) for (let x = 4; x < 7; x++) map.elevations[row][x] = height;
    const world = new WalkWorld([{ map, transform: home }], body), end = walk(world, place(world, 1, 3), { x: 1 }, 2);
    assert.equal(Math.abs(end.y - height) < 1e-6, climbs);
    if (!climbs) { assert.equal(end.obstacle?.kind, 'step'); assert.ok(Math.abs((end.obstacle as { height: number }).height - height) < 1e-6); assert.ok(end.x < 0); }
    const down = walk(world, place(world, 6, 3), { x: -1 }, 2);
    assert.equal(down.y, 0); assert.equal(down.grounded, true); assert.equal(down.falls, 0);
  }
});

test('ramps rise along their own direction', () => {
  for (const [direction, from, input, rise] of [[90, [1, 3], { x: 1 }, 1.5], [270, [6, 3], { x: -1 }, 1.5], [0, [3, 6], { z: 1 }, 1.5], [180, [3, 1], { z: -1 }, 1.5]] as const) {
    const map = room(); map.rows[3] = '#..R...#'; map.ramps = [{ x: 3, row: 3, direction, rise }];
    const beyond = direction === 90 ? (x: number) => x > 3 : direction === 270 ? (x: number) => x < 3 : undefined;
    for (let row = 1; row < 7; row++) for (let x = 1; x < 7; x++) if (beyond ? beyond(x) : direction === 0 ? row < 3 : row > 3) map.elevations[row][x] = rise;
    const world = new WalkWorld([{ map, transform: home }], body);
    let state = place(world, from[0], from[1]), middle = Infinity;
    for (let i = 0; i < 180; i++) { state = stepWalker(world, state, { x: 0, z: 0, run: false, ...(input as Partial<WalkInput>) }, 1 / 60); const c = at(3, 3); if (Math.hypot(state.x - c.x, state.z - c.z) < .06) middle = state.y; }
    assert.ok(Math.abs(state.y - rise) < 1e-6, `${direction}: ${state.y}`); assert.ok(Math.abs(middle - rise / 2) < .1, `${direction} middle ${middle}`);
  }
});

test('low ceilings, narrow openings and props block by the body size', () => {
  const low = room(); low.ceilings = [{ x: 4, row: 3, undersideY: 1.5 }];
  let world = new WalkWorld([{ map: low, transform: home }], body);
  assert.equal(walk(world, place(world, 1, 3), { x: 1 }, 2).obstacle?.kind, 'ceiling');
  low.ceilings[0].undersideY = 2; world = new WalkWorld([{ map: low, transform: home }], body);
  assert.ok(walk(world, place(world, 1, 3), { x: 1 }, 2).x > 3);
  const prop = room(); prop.rows[3] = '#...P..#';
  world = new WalkWorld([{ map: prop, transform: home }], body);
  assert.ok(walk(world, place(world, 1, 3), { x: 1 }, 2).x < 1);
  const narrow = room(); narrow.rows[3] = '#......D'; narrow.connections = [{ id: 'e', label: 'e', x: 7, row: 3, direction: 90, width: .7, height: 3, kind: 'door' }];
  world = new WalkWorld([{ map: narrow, transform: home, openPorts: ['e'] }], body);
  assert.ok(walk(world, place(world, 1, 3), { x: 1 }, 4).x < 6.1, 'a 0.7 m opening does not fit a 0.8 m body');
});

test('an opening without a room stops the body; pits and dead zones return it to the last safe floor', () => {
  const map = room(); map.rows[3] = '#......D'; map.connections = [{ id: 'e', label: 'e', x: 7, row: 3, direction: 90, width: 2, height: 3, kind: 'door' }];
  let world = new WalkWorld([{ map, transform: home }], body), end = walk(world, place(world, 1, 3), { x: 1 }, 4);
  assert.equal(end.obstacle?.kind, 'exit'); assert.ok(end.x < 8);
  for (const bottoms of [undefined, [{ x: 4, row: 3, kind: 'deadzone' as const, y: -3, thickness: .2 }]]) {
    const pit = room(); pit.rows[3] = '#..._..#'; if (bottoms) pit.pitBottoms = bottoms;
    world = new WalkWorld([{ map: pit, transform: home }], body);
    let state = place(world, 1, 3); for (let i = 0; i < 400 && !state.falls; i++) state = stepWalker(world, state, { x: 1, z: 0, run: false }, 1 / 60);
    assert.equal(state.falls, 1); assert.equal(state.y, 0); assert.ok(state.x < 0); assert.equal(state.grounded, true);
  }
  const floor = room(); floor.rows[3] = '#..._..#'; floor.pitBottoms = [{ x: 4, row: 3, kind: 'floor', y: -2, thickness: .2 }];
  world = new WalkWorld([{ map: floor, transform: home }], body); end = walk(world, place(world, 1, 3), { x: 1 }, 2);
  assert.equal(end.y, -2); assert.equal(end.falls, 0); assert.equal(end.obstacle?.kind, 'step', 'cannot climb back out');
});

test('there is no spawn without standable floor, and long frames never tunnel through walls', () => {
  assert.equal(new WalkWorld([{ map: room(Array(8).fill('########')), transform: home }], body).spawn(), undefined);
  const world = new WalkWorld([{ map: room(), transform: home }], body); let state = place(world, 6, 3);
  for (let i = 0; i < 40; i++) state = stepWalker(world, state, { x: 1, z: 0, run: true }, 5);
  assert.ok(state.x <= 6 - body.radius + .01);
});

function doorRoom(name: string, doors: [string, 0 | 90 | 180 | 270][], elevation = 0): GridMap {
  const map = room(); map.name = name; map.elevations = Array.from({ length: 8 }, () => Array(8).fill(elevation));
  map.connections = doors.map(([id, direction]) => { const x = direction === 90 ? 7 : direction === 270 ? 0 : 3, row = direction === 180 ? 7 : direction === 0 ? 0 : 3; map.rows[row] = map.rows[row].slice(0, x) + 'D' + map.rows[row].slice(x + 1); return { id, label: id, x, row, direction, width: 2, height: 3, kind: 'door' }; });
  return map;
}

test('rooms chain through several openings and the body walks across all of them', () => {
  const a = doorRoom('a', [['e', 90]]), b = doorRoom('b', [['w', 270], ['n', 0]], 1), c = doorRoom('c', [['x', 90]], -2), before = structuredClone([a, b, c]);
  const layout = arrangeRooms(a, [{ map: b, parent: 0, parentPort: 'e', port: 'w' }, { map: c, parent: 1, parentPort: 'n', port: 'x' }]);
  assert.deepEqual(layout.issues, [[], []]); assert.deepEqual(layout.openPorts, [['e'], ['w', 'n'], ['x']]);
  assert.deepEqual(layout.transforms[1], { rotationY: 0, position: { x: 16, y: -1, z: 0 } });
  assert.equal(layout.transforms[2].position.y, 2); assert.deepEqual([a, b, c], before);
  const world = new WalkWorld([a, b, c].map((map, i) => ({ map, transform: layout.transforms[i], openPorts: layout.openPorts[i] })), body);
  let state = place(world, 6, 3); state = walk(world, state, { x: 1 }, 2.2);
  assert.equal(world.moduleAt(state.x, state.z), 1); assert.equal(state.y, 0);
  // Stand under b's north opening, then go through it into c.
  const door = { x: 16 + at(3, 0).x }; state = walk(world, state, { x: Math.sign(door.x - state.x) }, Math.abs(door.x - state.x) / WALK_SPEED);
  state = walk(world, state, { z: 1 }, 3); assert.equal(world.moduleAt(state.x, state.z), 2, JSON.stringify(state)); assert.equal(state.falls, 0);
});

test('room layout reports reused openings, overlaps with other rooms and unknown openings without moving the rest', () => {
  const hub = doorRoom('hub', [['e', 90], ['w', 270]]), leaf = doorRoom('leaf', [['p', 270], ['q', 90]]);
  const reused = arrangeRooms(hub, [{ map: leaf, parent: 0, parentPort: 'e', port: 'p' }, { map: leaf, parent: 0, parentPort: 'e', port: 'p' }]);
  assert.deepEqual(reused.issues[0], []); assert.ok(reused.issues[1].some(i => i.severity === 'error' && /이미/.test(i.message))); assert.ok(reused.issues[1].some(i => /1번째 방\(leaf\)/.test(i.message)));
  const broken = arrangeRooms(hub, [{ map: leaf, parent: 0, parentPort: 'missing', port: 'p' }, { map: leaf, parent: 0, parentPort: 'w', port: 'q' }]);
  assert.equal(broken.issues[0][0].severity, 'error'); assert.ok(Number.isNaN(broken.transforms[0 + 1].position.x)); assert.deepEqual(broken.issues[1], []); assert.equal(broken.transforms[2].position.x, -16);
  assert.deepEqual(arrangeRooms(hub, []), { transforms: [{ position: { x: 0, y: 0, z: 0 }, rotationY: 0 }], issues: [], openPorts: [[]] });
});

test('the sample map can be walked from every opening', () => {
  const map = createDemoMap(), world = new WalkWorld([{ map, transform: home }], body);
  for (const connection of map.connections) {
    const [dx, dy] = ({ 0: [0, -1], 90: [1, 0], 180: [0, 1], 270: [-1, 0] } as const)[connection.direction];
    const state = world.spawn({ x: connection.x - dx, row: connection.row - dy }); assert.ok(state, connection.id);
    assert.ok(Math.hypot(...(() => { const e = walk(world, state!, { x: -dx, z: dy }, .4); return [e.x - state!.x, e.z - state!.z]; })()) > .5, connection.id);
  }
});
