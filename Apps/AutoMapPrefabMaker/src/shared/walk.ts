import type { AssetBinding, Cell, GridMap, Vec3 } from './types';
import type { ModuleTransform } from './editing';
import { connectionPose, doorRotation, FLOOR_THICKNESS_RATIO } from './map';
import { connectionAt, connectionCells } from './connections';
import { fixturePosition } from './features';
import { propPosition } from './props';
import { resolvedStructureFill } from './structures';
import { terrainSurfaceY, wallBaseY, wallTopY } from './wall-geometry';

/**
 * Walking on the blockout, using the same meters and rules as the map itself: cell heights, ramps, step
 * limit, openings, measured props and ceilings. It is a layout check, not the game's character controller.
 */
export interface WalkModule { map: GridMap; transform: ModuleTransform; bindings?: readonly AssetBinding[]; /** Openings that lead into another placed room. */ openPorts?: readonly string[] }
export interface WalkBody { radius: number; height: number }
export interface WalkInput { x: number; z: number; run: boolean }
export type WalkObstacle = { kind: 'wall' | 'ceiling' | 'exit' } | { kind: 'step'; height: number };
export interface WalkState extends Vec3 { vy: number; grounded: boolean; safe: Vec3; /** Counts falls into a pit without a floor or a dead zone. */ falls: number; obstacle?: WalkObstacle }
interface Box { minX: number; maxX: number; minZ: number; maxZ: number; bottom: number; top: number; kind: 'wall' | 'ceiling' | 'exit' }
interface Surface { y: number; dead: boolean }

const DIRECTIONS = { 0: [0, -1], 90: [1, 0], 180: [0, 1], 270: [-1, 0] } as const;
export const WALK_SPEED = 5, RUN_SPEED = 8;
const GRAVITY = 22, MAX_FALL = 40, HASH = 4, EPS = 1e-4;

export function rotateYaw(point: Vec3, degrees: number): Vec3 {
  const angle = degrees * Math.PI / 180, cosine = Math.cos(angle), sine = Math.sin(angle);
  return { x: point.x * cosine + point.z * sine, y: point.y, z: -point.x * sine + point.z * cosine };
}

export class WalkWorld {
  readonly modules: readonly WalkModule[];
  readonly body: WalkBody;
  private readonly hash = new Map<string, Box[]>();
  private lowest = 0;

  constructor(modules: readonly WalkModule[], body: WalkBody) {
    this.modules = modules; this.body = body;
    this.lowest = Math.min(...modules.map(module => module.transform.position.y + Math.min(0, ...module.map.elevations.flat(), ...(module.map.pitBottoms ?? []).map(bottom => bottom.y)))) - 8;
    for (const module of modules) this.addColliders(module);
  }
  /** A fall below this height can no longer land on anything. */
  get floorLimit() { return this.lowest; }

  private add(module: WalkModule, center: Vec3, size: { x: number; z: number }, bottom: number, top: number, kind: Box['kind'], yaw = 0) {
    if (top - bottom < EPS || size.x < EPS || size.z < EPS) return;
    const world = rotateYaw(center, module.transform.rotationY), angle = (module.transform.rotationY + yaw) * Math.PI / 180;
    const halfX = (Math.abs(Math.cos(angle)) * size.x + Math.abs(Math.sin(angle)) * size.z) / 2;
    const halfZ = (Math.abs(Math.sin(angle)) * size.x + Math.abs(Math.cos(angle)) * size.z) / 2;
    const x = world.x + module.transform.position.x, z = world.z + module.transform.position.z, y = module.transform.position.y;
    const box: Box = { minX: x - halfX, maxX: x + halfX, minZ: z - halfZ, maxZ: z + halfZ, bottom: bottom + y, top: top + y, kind };
    for (let hx = Math.floor(box.minX / HASH); hx <= Math.floor(box.maxX / HASH); hx++) for (let hz = Math.floor(box.minZ / HASH); hz <= Math.floor(box.maxZ / HASH); hz++) {
      const key = `${hx}:${hz}`, list = this.hash.get(key);
      if (list) list.push(box); else this.hash.set(key, [box]);
    }
  }
  private addColliders(module: WalkModule) {
    const { map } = module, cell = map.cellSize, bindings = module.bindings ?? [];
    const center = (c: Cell, y = 0): Vec3 => ({ x: (c.x - (map.width - 1) / 2) * cell, y, z: ((map.height - 1) / 2 - c.row) * cell });
    const full = { x: cell, z: cell };
    const measured = new Set((map.propInstances ?? []).flatMap(prop => prop.cells).map(c => `${c.x}:${c.row}`));
    for (let row = 0; row < map.height; row++) for (let x = 0; x < map.width; x++) {
      const c = { x, row }, tile = map.rows[row][x], y = map.elevations[row][x];
      if (tile === '#') this.add(module, center(c), full, Math.min(y, wallBaseY(map, c, bindings)), wallTopY(map, c, bindings), 'wall');
      else if (tile === 'P' && !measured.has(`${x}:${row}`)) this.add(module, center(c), { x: cell * .7, z: cell * .7 }, y, y + cell * .6, 'wall');
      else if (tile === 'D' && !connectionAt(map, x, row)) {
        const horizontal = doorRotation(map, row, x) === 90;
        for (const side of [-cell * .37, cell * .37]) { const p = center(c); this.add(module, { ...p, x: p.x + (horizontal ? 0 : side), z: p.z + (horizontal ? side : 0) }, { x: cell * .18, z: cell * .18 }, y, y + cell, 'wall'); }
      }
    }
    for (const connection of map.connections) {
      const cells = connectionCells(map, connection), pose = connectionPose(map, connection), [dx, dy] = DIRECTIONS[connection.direction];
      const span = cells.length * cell, spare = (span - connection.width) / 2, along = dx === 0 ? { x: 1, z: 0 } : { x: 0, z: 1 };
      const middle = { x: pose.position.x - dx * cell / 2, y: 0, z: pose.position.z + dy * cell / 2 }, floor = pose.position.y;
      const across = (length: number, depth: number) => along.x ? { x: length, z: depth } : { x: depth, z: length };
      if (spare > EPS) for (const side of [-1, 1]) {
        const offset = side * (connection.width + spare) / 2;
        this.add(module, { x: middle.x + along.x * offset, y: 0, z: middle.z + along.z * offset }, across(spare, cell), floor, floor + connection.height + cell, 'wall');
      }
      this.add(module, middle, across(span, cell), floor + connection.height, floor + connection.height + cell, 'ceiling');
      // The outside of an opening is empty until another room is placed there.
      if (!module.openPorts?.includes(connection.id)) this.add(module, pose.position, across(span, .05), floor - 1, floor + connection.height + cell, 'exit');
    }
    for (const ceiling of map.ceilings ?? []) this.add(module, center(ceiling), full, ceiling.undersideY, ceiling.undersideY + cell * FLOOR_THICKNESS_RATIO, 'ceiling');
    for (const fill of map.structureFills ?? []) {
      const resolved = resolvedStructureFill(map, fill, bindings) ?? fill;
      this.add(module, resolved.position, { x: resolved.size.x, z: resolved.size.z }, resolved.position.y - resolved.size.y / 2, resolved.position.y + resolved.size.y / 2, 'wall');
    }
    for (const prop of map.propInstances ?? []) if (prop.blocksMovement) {
      const position = propPosition(map, prop, bindings.find(binding => binding.id === prop.bindingId));
      this.add(module, position, { x: prop.size.x, z: prop.size.z }, position.y, position.y + prop.size.y, 'wall');
    }
    for (const fixture of map.fixtures ?? []) {
      if (fixture.wall || (fixture.anchor ?? 'floor') !== 'floor' || !['column', 'gate', 'secretDoor', 'railing'].includes(fixture.role)) continue;
      const position = fixturePosition(map, fixture), tall = fixture.role !== 'railing';
      this.add(module, position, fixture.role === 'column' ? { x: cell * .3, z: cell * .3 } : { x: cell * .85, z: cell * .18 }, position.y, position.y + cell * (tall ? 1.3 : .55), 'wall', fixture.direction);
    }
  }
  private near(x: number, z: number): Box[] {
    const r = this.body.radius, found = new Set<Box>();
    for (const px of [x - r, x + r]) for (const pz of [z - r, z + r]) for (const box of this.hash.get(`${Math.floor(px / HASH)}:${Math.floor(pz / HASH)}`) ?? []) found.add(box);
    return [...found];
  }
  /** Highest walkable top at this point that is not above `limit`. */
  surfaceAt(x: number, z: number, limit = Infinity): Surface | undefined {
    let best: Surface | undefined;
    for (const module of this.modules) {
      const { map } = module, cell = map.cellSize, t = module.transform;
      const local = rotateYaw({ x: x - t.position.x, y: 0, z: z - t.position.z }, -t.rotationY);
      const c = { x: Math.floor(local.x / cell + map.width / 2), row: Math.floor(map.height / 2 - local.z / cell) };
      const tile = map.rows[c.row]?.[c.x];
      if (tile === undefined) continue;
      const tops: Surface[] = [];
      if (tile === '_' || tile === 'B') for (const bottom of map.pitBottoms ?? []) if (bottom.x === c.x && bottom.row === c.row) tops.push({ y: bottom.y, dead: bottom.kind === 'deadzone' });
      const base = terrainSurfaceY(map, c, module.bindings);
      if (base !== undefined) {
        let y = base;
        const ramp = tile === 'R' ? map.ramps.find(item => item.x === c.x && item.row === c.row) : undefined;
        if (ramp) {
          const u = local.x / cell + map.width / 2 - c.x, v = map.height / 2 - local.z / cell - c.row;
          const progress = ramp.direction === 0 ? 1 - v : ramp.direction === 180 ? v : ramp.direction === 90 ? u : 1 - u;
          y += ramp.rise * Math.min(1, Math.max(0, progress));
        }
        tops.push({ y, dead: false });
      }
      for (const top of tops) { const y = top.y + t.position.y; if (y <= limit + EPS && (!best || y > best.y)) best = { y, dead: top.dead }; }
    }
    return best;
  }
  stepLimit(x: number, z: number): number {
    for (const module of this.modules) {
      const local = rotateYaw({ x: x - module.transform.position.x, y: 0, z: z - module.transform.position.z }, -module.transform.rotationY);
      if (Math.abs(local.x) <= module.map.width * module.map.cellSize / 2 && Math.abs(local.z) <= module.map.height * module.map.cellSize / 2) return module.map.maxStepHeight;
    }
    return this.modules[0].map.maxStepHeight;
  }
  /** Index of the room under this point; rooms added later win where they meet. */
  moduleAt(x: number, z: number): number {
    for (let index = this.modules.length - 1; index >= 0; index--) {
      const { map, transform } = this.modules[index], local = rotateYaw({ x: x - transform.position.x, y: 0, z: z - transform.position.z }, -transform.rotationY);
      const tile = map.rows[Math.floor(map.height / 2 - local.z / map.cellSize)]?.[Math.floor(local.x / map.cellSize + map.width / 2)];
      if (tile && tile !== '_') return index;
    }
    return -1;
  }
  /** What stops the body from standing at this point at foot height `y`, if anything. */
  obstacleAt(x: number, z: number, y: number, step = this.stepLimit(x, z)): WalkObstacle | undefined {
    const { radius, height } = this.body;
    let ceiling: WalkObstacle | undefined;
    for (const box of this.near(x, z)) {
      if (box.top <= y + step + EPS || box.bottom >= y + height - EPS) continue;
      const dx = Math.max(box.minX - x, 0, x - box.maxX), dz = Math.max(box.minZ - z, 0, z - box.maxZ);
      if (dx * dx + dz * dz >= radius * radius - EPS) continue;
      if (box.kind !== 'ceiling') return { kind: box.kind };
      ceiling = { kind: 'ceiling' };
    }
    if (ceiling) return ceiling;
    // A ledge that is too high stops the body at its edge, not at its center.
    let rise = 0;
    for (const [ox, oz] of [[0, 0], [radius, 0], [-radius, 0], [0, radius], [0, -radius]]) {
      const surface = this.surfaceAt(x + ox, z + oz);
      if (surface && !surface.dead && surface.y - y > rise) rise = surface.y - y;
    }
    return rise > step + EPS ? { kind: 'step', height: rise } : undefined;
  }
  /** True when the straight line passes through something solid; used to keep the camera out of walls. */
  insideSolid(point: Vec3, margin = .1): boolean {
    return (this.hash.get(`${Math.floor(point.x / HASH)}:${Math.floor(point.z / HASH)}`) ?? []).some(box => box.kind === 'wall' && point.y > box.bottom - margin && point.y < box.top + margin
      && point.x > box.minX - margin && point.x < box.maxX + margin && point.z > box.minZ - margin && point.z < box.maxZ + margin);
  }
  /** A standable start: the preferred cell of the first room, else next to an opening, else any floor. */
  spawn(preferred?: Cell | null): WalkState | undefined {
    const { map, transform } = this.modules[0], cell = map.cellSize, candidates: Cell[] = [];
    if (preferred) candidates.push(preferred);
    for (const connection of map.connections) { const [dx, dy] = DIRECTIONS[connection.direction]; candidates.push({ x: connection.x - dx, row: connection.row - dy }); }
    for (let row = 0; row < map.height; row++) for (let x = 0; x < map.width; x++) if ('.B'.includes(map.rows[row][x])) candidates.push({ x, row });
    for (const c of candidates) {
      if (!'.DRB'.includes(map.rows[c.row]?.[c.x] ?? '_')) continue;
      const point = rotateYaw({ x: (c.x - (map.width - 1) / 2) * cell, y: 0, z: ((map.height - 1) / 2 - c.row) * cell }, transform.rotationY);
      const x = point.x + transform.position.x, z = point.z + transform.position.z, surface = this.surfaceAt(x, z);
      if (!surface || surface.dead || this.obstacleAt(x, z, surface.y)) continue;
      return { x, y: surface.y, z, vy: 0, grounded: true, safe: { x, y: surface.y, z }, falls: 0 };
    }
    return undefined;
  }
}

/** Advances the walker; pure apart from the given world, so a fixed input always gives the same path. */
export function stepWalker(world: WalkWorld, state: WalkState, input: WalkInput, seconds: number): WalkState {
  const dt = Math.min(.1, Math.max(0, seconds)), next: WalkState = { ...state, safe: { ...state.safe }, obstacle: undefined };
  const length = Math.hypot(input.x, input.z);
  if (length > EPS) {
    const distance = (input.run ? RUN_SPEED : WALK_SPEED) * Math.min(1, length) * dt, steps = Math.max(1, Math.ceil(distance / (world.body.radius / 2)));
    const dx = input.x / length * distance / steps, dz = input.z / length * distance / steps;
    for (let index = 0; index < steps; index++) {
      const limit = next.grounded ? undefined : 0;
      const blocked = world.obstacleAt(next.x + dx, next.z + dz, next.y, limit);
      if (!blocked) { next.x += dx; next.z += dz; }
      else {
        next.obstacle = blocked;
        if (Math.abs(dx) > EPS && !world.obstacleAt(next.x + dx, next.z, next.y, limit)) next.x += dx;
        else if (Math.abs(dz) > EPS && !world.obstacleAt(next.x, next.z + dz, next.y, limit)) next.z += dz;
        else break;
      }
      if (next.grounded) {
        // Follow stairs and small drops; a larger drop becomes a fall.
        const step = world.stepLimit(next.x, next.z), ground = world.surfaceAt(next.x, next.z, next.y + step);
        if (ground && next.y - ground.y <= step + EPS) next.y = ground.y;
        else { next.grounded = false; next.vy = 0; }
      }
    }
  }
  const step = world.stepLimit(next.x, next.z), ground = world.surfaceAt(next.x, next.z, next.y + step);
  if (next.grounded && (!ground || next.y - ground.y > step + EPS)) { next.grounded = false; next.vy = 0; }
  if (!next.grounded) {
    next.vy = Math.max(-MAX_FALL, next.vy - GRAVITY * dt);
    const y = next.y + next.vy * dt;
    if (ground && y <= ground.y) { next.y = ground.y; next.vy = 0; next.grounded = true; } else next.y = y;
  }
  const landed = next.grounded ? world.surfaceAt(next.x, next.z, next.y + EPS) : undefined;
  if (landed?.dead || next.y < world.floorLimit) return { ...next, ...state.safe, vy: 0, grounded: true, safe: { ...state.safe }, falls: state.falls + 1 };
  // Only a place with floor all around is kept, so a fall never returns the walker to the very edge.
  if (next.grounded && [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, z]) => { const s = world.surfaceAt(next.x + x * world.body.radius * 1.5, next.z + z * world.body.radius * 1.5, next.y + step); return s && !s.dead && next.y - s.y <= step + EPS; }))
    next.safe = { x: next.x, y: next.y, z: next.z };
  return next;
}
