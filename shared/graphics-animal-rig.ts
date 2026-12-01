/** Joint positions for a local Auto-Rig Pro animal rig. Positions are fractions of the model's box, seen with
 *  its front toward -Y: x 0 (its right) to 1 (its left), y 0 (front) to 1 (back), z 0 (ground) to 1 (top). */
export type AnimalBody = 'quadruped' | 'bird';
export type AnimalFront = 'neg-y' | 'pos-y' | 'pos-x' | 'neg-x';
export type Point3 = [number, number, number];
export type AnimalRigPlan = {
  schemaVersion: 1; sourceVersionId: string; body: AnimalBody; front: AnimalFront; ears: boolean; tail: boolean;
  /** Box of the model as seen on screen. The rigging copy must have the same proportions. */
  size: Point3; markers: Record<string, Point3>;
};
export type AnimalMarker = { id: string; label: string; group: 'body' | 'hind' | 'fore' | 'ear' | 'tail' | 'wing'; paired: boolean; next?: string };
const marker = (id: string, label: string, group: AnimalMarker['group'], paired: boolean, next?: string): AnimalMarker => ({ id, label, group, paired, next });
const spine = [marker('pelvis', '골반', 'body', false, 'spine'), marker('spine', '등 가운데', 'body', false, 'chest'), marker('chest', '목 시작', 'body', false, 'headBase'),
  marker('headBase', '머리 시작', 'body', false, 'headTop'), marker('headTop', '머리 끝', 'body', false)];
const quadruped = [...spine,
  marker('hindHip', '뒷다리 시작', 'hind', true, 'hindKnee'), marker('hindKnee', '뒷무릎', 'hind', true, 'hindHock'), marker('hindHock', '뒤꿈치', 'hind', true, 'hindAnkle'),
  marker('hindAnkle', '뒷발목', 'hind', true, 'hindToe'), marker('hindToe', '뒷발 끝', 'hind', true),
  marker('foreTop', '앞다리 시작', 'fore', true, 'foreElbow'), marker('foreElbow', '앞팔꿈치', 'fore', true, 'foreWrist'), marker('foreWrist', '앞손목', 'fore', true, 'foreAnkle'),
  marker('foreAnkle', '앞발목', 'fore', true, 'foreToe'), marker('foreToe', '앞발 끝', 'fore', true),
  marker('earBase', '귀 시작', 'ear', true, 'earTip'), marker('earTip', '귀 끝', 'ear', true),
  marker('tailStart', '꼬리 시작', 'tail', false, 'tailEnd'), marker('tailEnd', '꼬리 끝', 'tail', false)];
const bird = [...spine,
  marker('hindHip', '다리 시작', 'hind', true, 'hindKnee'), marker('hindKnee', '무릎', 'hind', true, 'hindAnkle'), marker('hindAnkle', '발목', 'hind', true, 'hindToe'), marker('hindToe', '발 끝', 'hind', true),
  marker('wingRoot', '날개 시작', 'wing', true, 'wingElbow'), marker('wingElbow', '날개 팔꿈치', 'wing', true, 'wingWrist'), marker('wingWrist', '날개 손목', 'wing', true, 'wingTip'), marker('wingTip', '날개 끝', 'wing', true)];
export const animalMarkers = (body: AnimalBody, ears = true, tail = true): AnimalMarker[] =>
  (body === 'bird' ? bird : quadruped).filter(item => item.group === 'ear' ? ears : item.group === 'tail' ? tail : true);
export const isAnimalBody = (value: unknown): value is AnimalBody => value === 'quadruped' || value === 'bird';
/** People and upright creatures use Auto-Rig Pro's humanoid detection; these body plans never fit it. */
export const supportsHumanoidAutoRig = (subject: unknown): boolean => typeof subject === 'string' && ['human', 'creature', 'monster', 'robot', 'spirit', 'undead'].includes(subject);
/** R02 settings that Auto-Rig Pro performs locally. Anything else keeps the previous route. */
export const usesAnimalRig = (taskId: string | undefined, settings: Record<string, unknown>): boolean => taskId === 'R02' && isAnimalBody(settings.rigBody);

const fronts: AnimalFront[] = ['neg-y', 'pos-y', 'pos-x', 'neg-x'];
const point = (value: unknown): value is Point3 => Array.isArray(value) && value.length === 3 && value.every(item => typeof item === 'number' && Number.isFinite(item));
export function parseAnimalRigPlan(value: unknown): AnimalRigPlan {
  let plan: AnimalRigPlan;
  try { plan = typeof value === 'string' ? JSON.parse(value) : value as AnimalRigPlan; } catch { throw Error('저장된 관절 위치를 읽을 수 없습니다. 관절 위치를 다시 맞추세요.'); }
  if (!plan || typeof plan !== 'object' || plan.schemaVersion !== 1) throw Error('관절 위치를 먼저 맞추세요.');
  const wanted = isAnimalBody(plan.body) ? animalMarkers(plan.body, plan.ears === true, plan.tail === true) : [];
  if (!wanted.length || !fronts.includes(plan.front) || typeof plan.ears !== 'boolean' || typeof plan.tail !== 'boolean' || typeof plan.sourceVersionId !== 'string' || !plan.sourceVersionId ||
    !point(plan.size) || plan.size.some(item => item <= 0) || !plan.markers || Object.keys(plan.markers).length !== wanted.length ||
    wanted.some(item => !point(plan.markers[item.id]) || plan.markers[item.id].some(axis => axis < -.1 || axis > 1.1)))
    throw Error('관절 위치가 완전하지 않습니다. 관절 위치를 다시 맞추세요.');
  for (const item of wanted) if (item.paired && plan.markers[item.id][0] <= .5) throw Error(`${item.label}의 왼쪽 위치가 가운데를 넘었습니다.`);
  const size = plan.size, longest = Math.max(...size);
  for (const item of wanted) if (item.next && Math.hypot(...plan.markers[item.id].map((axis, index) => (axis - plan.markers[item.next!][index]) * size[index])) < longest * .01)
    throw Error(`${item.label}과 다음 관절이 겹쳐 있습니다.`);
  return { schemaVersion: 1, sourceVersionId: plan.sourceVersionId, body: plan.body, front: plan.front, ears: plan.ears, tail: plan.tail, size: [...size] as Point3,
    markers: Object.fromEntries(wanted.map(item => [item.id, (item.paired ? plan.markers[item.id] : [.5, plan.markers[item.id][1], plan.markers[item.id][2]]).map(axis => Math.round(axis * 1e5) / 1e5) as Point3])) };
}

/** Turn model-space points (Blender axes) so the chosen front faces -Y, then express them as box fractions. */
export function canonicalPoints(points: ArrayLike<number>, front: AnimalFront): { points: Float32Array; size: Point3 } {
  const result = new Float32Array(points.length), low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < points.length; i += 3) {
    const x = points[i], y = points[i + 1];
    const turned = front === 'neg-y' ? [x, y] : front === 'pos-y' ? [-x, -y] : front === 'pos-x' ? [y, -x] : [-y, x];
    result[i] = turned[0]; result[i + 1] = turned[1]; result[i + 2] = points[i + 2];
    for (let axis = 0; axis < 3; axis++) { low[axis] = Math.min(low[axis], result[i + axis]); high[axis] = Math.max(high[axis], result[i + axis]); }
  }
  const size = high.map((value, axis) => value - low[axis]) as Point3;
  if (size.some(value => !(value > 0))) throw Error('모델의 크기를 확인할 수 없습니다.');
  for (let i = 0; i < result.length; i++) result[i] = (result[i] - low[i % 3]) / size[i % 3];
  return { points: result, size };
}

type Vertex = { x: number; f: number; z: number };
const quantile = (values: number[], at: number) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * at)))] : NaN; };
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** A head rises above the back and ears stand up: the taller end of the longer horizontal side is the front. */
export function guessAnimalFront(points: ArrayLike<number>, body: AnimalBody): AnimalFront {
  const box = canonicalPoints(points, 'neg-y'), sideways = body === 'bird' ? box.size[0] < box.size[1] * .8 : box.size[0] > box.size[1];
  const axis = body === 'bird' ? (sideways ? 1 : 1) : sideways ? 0 : 1;
  const top = { low: [] as number[], high: [] as number[] };
  for (let i = 0; i + 2 < box.points.length; i += 3) { const at = box.points[i + axis]; if (at < .35) top.low.push(box.points[i + 2]); else if (at > .65) top.high.push(box.points[i + 2]); }
  const lower = quantile(top.low, .97) >= quantile(top.high, .97);
  return axis === 1 ? (lower ? 'neg-y' : 'pos-y') : lower ? 'neg-x' : 'pos-x';
}

/** A starting point only: every joint stays editable and nothing is rigged before the person confirms it. */
export function guessAnimalMarkers(canonical: { points: Float32Array; size: Point3 }, body: AnimalBody): Record<string, Point3> {
  const { points, size } = canonical, all: Vertex[] = [];
  for (let i = 0; i + 2 < points.length; i += 3) all.push({ x: points[i], f: 1 - points[i + 1], z: points[i + 2] });
  const place = (x: number, f: number, z: number): Point3 => [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, 1 - f)), Math.min(1, Math.max(0, z))];
  const left = all.filter(v => v.x > .5);
  /** Middle of the left half near a side-view position, so a leg joint sits inside the leg. */
  const lateral = (f: number, z: number, fallback: number, reach = .05) => {
    for (const scale of [1, 2]) {
      const near = left.filter(v => Math.abs(v.f - f) * size[1] < reach * scale * size[2] && Math.abs(v.z - z) < reach * scale);
      if (near.length >= 6) { const low = quantile(near.map(v => v.x), .05), high = quantile(near.map(v => v.x), .95); return Math.max(.53, (low + high) / 2); }
    }
    return fallback;
  };
  const ground = left.filter(v => v.z < .07).map(v => v.f).sort((a, b) => a - b);
  let cut = -1, gap = 0;
  for (let i = 1; i < ground.length; i++) if (ground[i] - ground[i - 1] > gap) { gap = ground[i] - ground[i - 1]; cut = i; }
  if (body === 'bird') {
    const foot: [number, number] = ground.length ? [ground[0], ground[ground.length - 1]] : [.35, .6];
    const axisF = foot[0] + (foot[1] - foot[0]) * .3, footX = lateral(axisF, .03, .57);
    const core = all.filter(v => Math.abs(v.x - .5) * size[0] < size[2] * .12);
    // Legs stand beside the centre line, so the body is measured along a narrow strip of it.
    const slice = core.filter(v => Math.abs(v.x - .5) * size[0] < size[2] * .03 && Math.abs(v.f - axisF) < .08);
    const belly = quantile(slice.filter(v => v.z > .15).map(v => v.z), .02) || .35, back = quantile(slice.map(v => v.z), .98) || .65;
    const middle = (belly + back) / 2, topZ = quantile(core.map(v => v.z), 1), head = core.filter(v => v.z > topZ - .12);
    const headF = mean(head.map(v => v.f)), chestF = Math.min(.9, axisF + (headF - axisF) * .75), chestZ = middle + (topZ - middle) * .28;
    const wings = left.filter(v => (v.x - .5) * size[0] > size[2] * .2 && v.z > belly * .6);
    const tipX = quantile(wings.map(v => v.x), .99), wingAt = (t: number): Point3 => {
      const x = .5 + (tipX - .5) * t, near = wings.filter(v => Math.abs(v.x - x) < .04);
      return near.length ? place(x, mean(near.map(v => v.f)), mean(near.map(v => v.z))) : place(x, chestF, chestZ);
    };
    const spread = Number.isFinite(tipX) && tipX > .6;
    return { pelvis: place(.5, axisF - .1, middle), spine: place(.5, (axisF - .1 + chestF) / 2, middle + (chestZ - middle) * .5), chest: place(.5, chestF, chestZ),
      headBase: place(.5, headF, topZ - .12), headTop: place(.5, headF, topZ - .01),
      hindHip: place(Math.max(.53, footX - .01), axisF, belly + (back - belly) * .25), hindKnee: place(footX, axisF + .05, belly * .68), hindAnkle: place(footX, axisF - .03, .06), hindToe: place(footX, foot[1], .02),
      wingRoot: spread ? wingAt(.14) : place(.58, chestF, chestZ), wingElbow: spread ? wingAt(.38) : place(.6, chestF - .12, chestZ - .05), wingWrist: spread ? wingAt(.68) : place(.6, chestF - .02, chestZ - .12), wingTip: spread ? wingAt(.98) : place(.58, chestF - .3, chestZ - .15) };
  }
  // Two foot prints on the ground, or the usual proportions when the model has no clear gap.
  const clear = cut > 0 && gap > .06;
  const hind: [number, number] = clear ? [ground[0], ground[cut - 1]] : [.12, .28], fore: [number, number] = clear ? [ground[cut], ground[ground.length - 1]] : [.62, .78];
  const between = clear ? (hind[1] + fore[0]) / 2 : .45;
  const core = all.filter(v => Math.abs(v.x - .5) < .18), slice = core.filter(v => Math.abs(v.f - between) < .06);
  const belly = slice.length ? quantile(slice.map(v => v.z), .02) : .3, back = slice.length ? quantile(slice.map(v => v.z), .98) : .6, thick = back - belly;
  const rows = Array.from({ length: 50 }, (_, i) => { const zs = all.filter(v => v.z > belly * .9 && v.f >= i / 50 && v.f < (i + 1) / 50).map(v => v.z); return zs.length > 3 ? Math.max(...zs) - Math.min(...zs) : 0; });
  const rumpRow = rows.findIndex(height => height > thick * .5), rump = rumpRow < 0 ? .05 : rumpRow / 50;
  const tailPoints = all.filter(v => v.f < rump + .01 && v.z > belly), hasTail = rump > .015 && tailPoints.length > 5;
  const tailEnd = hasTail ? tailPoints.reduce((best, v) => v.f < best.f ? v : best) : { x: .5, f: Math.max(0, rump - .04), z: back - thick * .2 };
  const hindF = hind[0] + (hind[1] - hind[0]) * .35, foreF = fore[0] + (fore[1] - fore[0]) * .35;
  const pelvisF = Math.max(rump + .06, Math.min(hindF, rump + .2)), chestF = Math.min(.92, foreF + .04), middle = belly + thick * .6;
  // Ears stand apart from the centre line, so the skull is read near the middle of the head.
  const frontPoints = all.filter(v => v.f > foreF), skull = frontPoints.filter(v => Math.abs(v.x - .5) * size[0] < size[2] * .025);
  const headTopZ = skull.length ? quantile(skull.map(v => v.z), .995) : .9, headF = skull.length ? mean(skull.filter(v => v.z > headTopZ - .12).map(v => v.f)) : .85;
  const headBaseZ = Math.max(back - thick * .1, headTopZ - Math.max(.12, (headTopZ - back) * .8)), neckF = Math.min(headF, chestF + (headF - chestF) * .55);
  const high = left.filter(v => v.f > foreF - .1 && v.z > headTopZ - .02), tip = high.length ? high.reduce((best, v) => v.z > best.z ? v : best) : undefined;
  const earTip = tip && tip.z > headTopZ ? place(Math.max(.53, tip.x), tip.f, tip.z) : place(.62, headF - .02, Math.min(1, headTopZ + .06));
  const earRoot = left.filter(v => Math.abs(v.z - headTopZ) < .03 && v.f > foreF - .1 && (v.x - .5) * size[0] > size[2] * .02);
  const earBase = earRoot.length ? place(Math.max(.53, mean(earRoot.map(v => v.x))), mean(earRoot.map(v => v.f)), headTopZ - .03) : place(.58, headF, headTopZ - .03);
  const hindX = lateral(hindF, .04, .72), foreX = lateral(foreF, .04, .7), legTop = belly + thick * .45;
  const upperX = (f: number, z: number, foot: number) => { const x = lateral(f, z, foot); return Math.min(Math.max(x, .55), Math.max(.6, foot + .12)); };
  return {
    pelvis: place(.5, pelvisF, middle), spine: place(.5, (pelvisF + chestF) / 2, middle + thick * .04), chest: place(.5, chestF, middle + thick * .05),
    headBase: place(.5, neckF, headBaseZ), headTop: place(.5, headF, headTopZ - .01),
    hindHip: place(upperX(pelvisF, legTop, hindX), pelvisF + .01, legTop), hindKnee: place(upperX(hindF, belly, hindX), hindF + (hind[1] - hind[0]) * .35, belly * .95),
    hindHock: place(hindX, hind[0] + (hind[1] - hind[0]) * .12, belly * .42), hindAnkle: place(hindX, hind[0] + (hind[1] - hind[0]) * .3, Math.min(.09, belly * .22)), hindToe: place(hindX, hind[1] - .01, .025),
    foreTop: place(upperX(foreF, legTop, foreX), foreF - .03, legTop + thick * .05), foreElbow: place(upperX(foreF, belly, foreX), foreF - .05, belly * .95),
    foreWrist: place(foreX, foreF, belly * .42), foreAnkle: place(foreX, foreF, Math.min(.09, belly * .22)), foreToe: place(foreX, fore[1] - .01, .025),
    earBase, earTip, tailStart: place(.5, rump + .02, hasTail ? mean(all.filter(v => Math.abs(v.f - rump) < .02 && v.z > middle).map(v => v.z)) || back - thick * .15 : back - thick * .15), tailEnd: place(.5, tailEnd.f + .01, tailEnd.z),
  };
}
