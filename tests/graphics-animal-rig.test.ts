import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { PNG } from "pngjs";
import { animalMarkers, canonicalPoints, guessAnimalFront, guessAnimalMarkers, parseAnimalRigPlan, supportsHumanoidAutoRig, usesAnimalRig, type AnimalRigPlan, type Point3 } from "../shared/graphics-animal-rig";
import { compileCreation, creationForSubject, creationInstructionUse, creationSettings } from "../shared/graphics-creation";
import { runGraphicsAnimalRig, savedGraphicsAnimalRig } from "../engine/graphics-animal-rig";
import { createGraphicsAstraExecutor } from "../engine/graphics-astra";
import type { GraphicsNativeArgs } from "../engine/graphics-native";
import type { AssetVersion, GraphicsObject } from "../shared/graphics";

const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const temp = (t: any) => { const root = fs.mkdtempSync(path.join(os.tmpdir(), "animal-")); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root; };

/** A rough body from point clouds: torso, head, ears, tail and four legs. The front faces -Y. */
function animalPoints(): number[] {
  const points: number[] = [], blob = (from: Point3, to: Point3, r0: number, r1: number) => {
    for (let i = 0; i <= 12; i++) for (let a = 0; a < 12; a++) for (let b = -2; b <= 2; b++) {
      const at = i / 12, r = r0 + (r1 - r0) * at, u = a / 12 * Math.PI * 2, v = b / 3 * Math.PI / 2;
      points.push(...[0, 1, 2].map(k => from[k] + (to[k] - from[k]) * at + r * [Math.cos(v) * Math.cos(u), Math.cos(v) * Math.sin(u), Math.sin(v)][k]));
    }
  };
  const both = (from: Point3, to: Point3, r0: number, r1: number) => { blob(from, to, r0, r1); blob([-from[0], from[1], from[2]], [-to[0], to[1], to[2]], r0, r1); };
  blob([0, .45, .66], [0, -.3, .68], .15, .17); blob([0, -.36, .74], [0, -.5, .94], .12, .1); blob([0, -.54, .96], [0, -.78, .88], .12, .06); blob([0, .52, .74], [0, .85, .9], .05, .025);
  both([.07, -.58, 1.02], [.11, -.56, 1.18], .04, .02); both([.12, .42, .62], [.13, .5, .24], .1, .05); both([.13, .5, .24], [.13, .4, .04], .05, .035); both([.12, -.3, .66], [.13, -.28, .1], .1, .04); both([.13, -.28, .06], [.13, -.36, .04], .04, .035);
  return points;
}
const plan = (change: Partial<AnimalRigPlan> = {}): AnimalRigPlan => {
  const canonical = canonicalPoints(animalPoints(), "neg-y"), markers = guessAnimalMarkers(canonical, "quadruped");
  return { schemaVersion: 1, sourceVersionId: "model-1", body: "quadruped", front: "neg-y", ears: true, tail: true, size: canonical.size, markers: Object.fromEntries(animalMarkers("quadruped").map(item => [item.id, markers[item.id]])), ...change };
};

test("joint guesses find the front and sit in the right parts of a four-legged body", () => {
  const points = animalPoints(), turned: number[] = [];
  assert.equal(guessAnimalFront(points, "quadruped"), "neg-y");
  for (let i = 0; i < points.length; i += 3) turned.push(-points[i + 1], points[i], points[i + 2]);
  assert.equal(guessAnimalFront(turned, "quadruped"), "pos-x");
  const a = canonicalPoints(points, "neg-y"), b = canonicalPoints(turned, "pos-x");
  assert(a.size.every((value, axis) => Math.abs(value - b.size[axis]) < 1e-6), "the same body is seen the same way from its front");
  const m = guessAnimalMarkers(a, "quadruped");
  assert(m.headTop[1] < m.chest[1] && m.chest[1] < m.pelvis[1] && m.pelvis[1] < m.tailEnd[1], "head, chest, pelvis and tail run front to back");
  assert(m.foreToe[1] < m.hindToe[1] && m.foreToe[2] < .1 && m.hindToe[2] < .1, "toes are on the ground, front feet in front");
  assert(m.hindHip[2] > m.hindKnee[2] && m.hindKnee[2] > m.hindHock[2] && m.hindHock[2] > m.hindAnkle[2]);
  assert(m.earTip[2] > m.earBase[2] && m.earTip[2] > .95);
  for (const item of animalMarkers("quadruped")) assert(item.paired ? m[item.id][0] > .5 : m[item.id][0] === .5, item.id);
  parseAnimalRigPlan(plan());
});

test("a joint plan is complete, on the correct side and never silently repaired", () => {
  const good = plan(), text = JSON.stringify(parseAnimalRigPlan(good));
  assert(text.length < 2000, "fits the saved option limit"); assert.deepEqual(parseAnimalRigPlan(text), parseAnimalRigPlan(good));
  for (const bad of [undefined, "", "{", {}, { ...good, body: "fish" }, { ...good, size: [1, 0, 1] }, { ...good, sourceVersionId: "" }, { ...good, markers: {} },
    { ...good, markers: { ...good.markers, extra: [.5, .5, .5] } }, { ...good, markers: { ...good.markers, pelvis: [.5, NaN, .5] } }, { ...good, markers: { ...good.markers, hindKnee: [.4, .5, .3] } },
    { ...good, markers: { ...good.markers, hindHock: good.markers.hindKnee } }, { ...good, tail: false }]) assert.throws(() => parseAnimalRigPlan(bad), /관절|위치|가운데/);
  const { tailStart, tailEnd, ...rest } = good.markers;
  assert.equal(parseAnimalRigPlan({ ...good, tail: false, markers: rest }).tail, false);
  assert.equal(parseAnimalRigPlan({ ...good, markers: { ...good.markers, pelvis: [.7, ...good.markers.pelvis.slice(1)] as Point3 } }).markers.pelvis[0], .5, "centre joints stay on the centre line");
});

test("animals use the local route and people or upright creatures use humanoid auto rigging", () => {
  assert.equal(usesAnimalRig("R02", { rigBody: "quadruped" }), true); assert.equal(usesAnimalRig("R02", { rigBody: "bird" }), true);
  for (const [task, settings] of [["R02", {}], ["R02", { rigBody: "" }], ["R01", { rigBody: "quadruped" }], ["N05", { rigBody: "bird" }]] as const) assert.equal(usesAnimalRig(task, settings), false);
  for (const subject of ["human", "creature", "robot", "undead"]) assert.equal(supportsHumanoidAutoRig(subject), true);
  for (const subject of ["animal", "bird", "aquatic", "insect", "weapon", undefined]) assert.equal(supportsHumanoidAutoRig(subject), false);
  assert.equal(creationInstructionUse("R02", { rigBody: "bird" }).used, false); assert.equal(creationInstructionUse("R02", {}).used, true);
  const object = (subject: string) => ({ id: "o", kind: "character", name: "", createdAt: "", selectedTasks: [], instruction: "", settings: {}, references: [], accepted: {}, creation: creationForSubject(subject) }) as unknown as GraphicsObject;
  assert.equal(creationSettings(object("animal"), "rig").rigBody, "quadruped"); assert.equal(creationSettings(object("bird"), "rig").rigBody, "bird"); assert.equal(creationSettings(object("creature"), "rig").rigBody, undefined);
  const animal = object("animal"); animal.creation!.stageSettings.rig!.values = { ...animal.creation!.stageSettings.rig!.values, rigType: "generic", rigMarkers: JSON.stringify(plan()) };
  assert.equal(compileCreation(animal, "R02").settings.rigBody, "quadruped");
});

function fakeBlender(change: (report: any, mode: string) => any = report => report) {
  const modes: string[] = [];
  return { modes, run: async (_binary: string, command: string[]) => {
    const q = read(command.at(-1)!); modes.push(q.mode);
    let report: any = { schemaVersion: 1, nonce: q.nonce, mode: q.mode, ok: true, paidSubmissions: 0, modelTurns: 0, osInputUsed: false };
    if (q.mode === "rig") {
      fs.writeFileSync(q.skin, JSON.stringify({ bones: [], weights: {} })); fs.writeFileSync(q.controlBlend, "control rig");
      report = { ...report, bones: 34, controlBones: 283, addonVersion: "3.77.41", nearestWeightVertices: 3, looseMeshes: [], attachedPieces: 2, skinSha256: hash(q.skin), controlSha256: hash(q.controlBlend) };
    } else { fs.writeFileSync(q.output, "rigged scene"); report.outputSha256 = hash(q.output); }
    fs.writeFileSync(q.report, JSON.stringify(change(report, q.mode)));
  } };
}
const runnerArgs = (root: string) => {
  const preparedBlend = path.join(root, "prepared.blend"); fs.writeFileSync(preparedBlend, "prepared scene");
  return { blenderPath: process.execPath, workerPath: path.resolve("integrations/blender/graphics_arp_animal.py"), preparedBlend, preparedSha256: hash(preparedBlend), plan: parseAnimalRigPlan(plan()),
    folder: path.join(root, "arp"), outputBlend: path.join(root, "asset.blend"), signal: new AbortController().signal, onProgress: () => {} };
};

test("the local runner keeps the original, records the result and reads it back without Blender", async t => {
  const root = temp(t), args = runnerArgs(root), blender = fakeBlender(), before = hash(args.preparedBlend);
  assert.equal(savedGraphicsAnimalRig(args.folder, args.outputBlend), undefined);
  const result = await runGraphicsAnimalRig(args, { runBlender: blender.run });
  assert.deepEqual(blender.modes, ["rig", "assemble"]); assert.equal(hash(args.preparedBlend), before);
  assert.equal(fs.readFileSync(args.outputBlend, "utf8"), "rigged scene"); assert.match(result.warnings.join("\n"), /34개.*Claude 호출·유료 서비스 없음[\s\S]*조각 2개[\s\S]*정점 3개/);
  assert.deepEqual(savedGraphicsAnimalRig(args.folder, args.outputBlend), result);
  await assert.rejects(runGraphicsAnimalRig(args, { runBlender: blender.run }), /기존 리깅 출력/); assert.equal(blender.modes.length, 2);
  fs.appendFileSync(args.outputBlend, "changed"); assert.throws(() => savedGraphicsAnimalRig(args.folder, args.outputBlend), /바뀌었습니다/);
});

test("a failed or mismatched local run never leaves an accepted output", async t => {
  for (const [name, change, message] of [
    ["worker message", (r: any) => ({ ...r, ok: false, error: "모프·스킨이 없는 리깅 전 모델이 필요합니다." }), /리깅 전 모델/],
    ["other request", (r: any) => ({ ...r, nonce: "other" }), /이번 요청과 다릅니다/], ["paid work", (r: any) => ({ ...r, paidSubmissions: 1 }), /이번 요청과 다릅니다/],
    ["changed skin", (r: any, mode: string) => mode === "rig" ? { ...r, skinSha256: "0" } : r, /중간 결과/], ["changed output", (r: any, mode: string) => mode === "assemble" ? { ...r, outputSha256: "0" } : r, /결과 또는 원본/],
  ] as const) await t.test(name, async child => {
    const args = runnerArgs(temp(child));
    await assert.rejects(runGraphicsAnimalRig(args, { runBlender: fakeBlender(change as any).run }), message);
    assert.equal(fs.existsSync(args.outputBlend), false); assert.equal(savedGraphicsAnimalRig(args.folder, args.outputBlend), undefined);
  });
  const args = runnerArgs(temp(t)); fs.writeFileSync(args.preparedBlend, "other scene");
  await assert.rejects(runGraphicsAnimalRig(args, { runBlender: fakeBlender().run }), /준비한 원본/);
});

function glb(file: string) { const json = Buffer.from('{"asset":{"version":"2.0"}} '), bytes = Buffer.alloc(20 + json.length); bytes.write("glTF", 0); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(bytes.length, 8); bytes.writeUInt32LE(json.length, 12); bytes.writeUInt32LE(0x4e4f534a, 16); json.copy(bytes, 20); fs.writeFileSync(file, bytes); }
function taskArgs(root: string, source: string, blenderPath: string, taskId = "R02", settings: Record<string, any> = {}): GraphicsNativeArgs {
  const version: AssetVersion = { id: "model-1", objectId: "o", role: "model", slot: "main", label: "model", createdAt: "2026-12-01", sourceVersionIds: [], provenance: { type: "import" }, warnings: [], files: [{ path: path.basename(source), kind: "blend", bytes: fs.statSync(source).size, sha256: hash(source) }] };
  return { projectRoot: root, workspacePath: path.join(root, "workspace.json"), object: { id: "o", kind: "character", name: "animal", createdAt: "2026-12-01", selectedTasks: [], instruction: "", settings: {}, references: [], accepted: { "model:main": "model-1" } },
    task: { id: "task-" + taskId, objectId: "o", taskId, createdAt: "2026-12-01", updatedAt: "2026-12-01", status: "running", inputVersionIds: ["model-1"], settings, instruction: "", outputVersionIds: [], backendJobIds: [], message: "", localOnly: true, requestHash: "r" } as GraphicsNativeArgs["task"],
    inputs: [version], blenderPath, resources: path.resolve("integrations"), signal: new AbortController().signal, onProgress: () => {} } as GraphicsNativeArgs;
}
const rigSettings = (value: AnimalRigPlan) => ({ rigType: "generic", rigBody: value.body, rigMarkers: JSON.stringify(value), rigEars: true, rigTail: true, sourceVersionId: "model-1" });

test("an animal rig task never starts Claude, is validated like every rig and recovers only a finished run", async t => {
  const root = temp(t), source = path.join(root, "model.blend"); fs.writeFileSync(source, "original");
  let local = 0;
  const validate = async (_binary: string, command: string[]) => {
    const q = read(command.at(-1)!);
    if (q.mode === "prepare") { fs.writeFileSync(q.outputBlend, "prepared"); fs.writeFileSync(q.report, JSON.stringify({ identity: q.identity, nonce: q.nonce, sourceSha256: q.sourceSha256, meshes: [{ id: "mesh-1" }] })); return; }
    assert.deepEqual(q.rigFeatures, ["ears", "tail"]); glb(path.join(q.output, "asset.glb"));
    for (const name of ["front", "side", "back"]) { const png = new PNG({ width: 4, height: 4 }); png.data.fill(120); fs.writeFileSync(path.join(q.output, name + ".png"), PNG.sync.write(png)); }
    fs.writeFileSync(q.report, JSON.stringify({ identity: q.identity, nonce: q.nonce, operation: q.operation, sourceSha256: q.sourceSha256, outputSha256: hash(q.outputBlend), passed: true, meshes: [{ id: "mesh-1" }], files: ["asset.glb", "front.png", "side.png", "back.png"], rigFeatures: { ears: [1], tail: [1] },
      checks: Object.fromEntries(["meshLineage", "topology", "materials", "weights", "deformation", "rigFeatures", "actionsPreserved"].map(key => [key, true])) }));
  };
  const make = () => createGraphicsAstraExecutor({ workerFactory: () => { throw Error("Claude must not start"); }, runBlender: validate as any,
    animalRig: async args => { local++; assert.equal(args.plan.body, "quadruped"); fs.writeFileSync(args.outputBlend, "rigged"); return runGraphicsAnimalRig({ ...args, outputBlend: args.outputBlend + ".new", folder: args.folder }, { runBlender: fakeBlender().run }); } });
  const args = taskArgs(root, source, process.execPath, "R02", rigSettings(parseAnimalRigPlan(plan())));
  const result = await make()(args);
  assert.equal(local, 1); assert.equal(result.role, "rig"); assert.equal(result.label, "Auto-Rig Pro 동물 리그");
  assert.equal(result.files[0].kind, "blend"); assert.deepEqual(result.files.filter(file => /control-rig\.blend$/.test(file.path)).map(file => file.kind), ["preview"], "the control rig is never a production source");
  assert.equal(fs.existsSync(path.join(root, "graphics/jobs/task-R02/astra/dispatch.json")), false);
  assert.deepEqual(await make()(args), result); assert.equal(local, 1, "a finished result is reused");
  const other = taskArgs(root, source, process.execPath, "R02", rigSettings(parseAnimalRigPlan(plan({ sourceVersionId: "another" })))); other.task.id = "task-other";
  await assert.rejects(make()(other), /다릅니다/); assert.equal(local, 1);
  const unplaced = taskArgs(root, source, process.execPath, "R02", { ...rigSettings(parseAnimalRigPlan(plan())), rigMarkers: "" }); unplaced.task.id = "task-unplaced";
  await assert.rejects(make()(unplaced), /관절 위치/); assert.equal(local, 1);
  const recovery = taskArgs(root, source, process.execPath, "R02", rigSettings(parseAnimalRigPlan(plan()))); recovery.task.id = "task-recovery"; recovery.recoveryOnly = true;
  await assert.rejects(make()(recovery), /복구/); assert.equal(local, 1, "recovery never starts a new rig");
});

const blender = process.env.PARTSMITH_TEST_BLENDER, arp = process.env.PARTSMITH_TEST_ARP === "1";
test("real Auto-Rig Pro rigs an animal, keeps the original mesh and lets a clip be authored on the game skeleton", { skip: !blender || !arp, timeout: 600_000 }, async t => {
  const root = temp(t), source = path.join(root, "model.blend"), script = path.resolve("tests/graphics-animal-rig-fixture.py");
  const python = (...args: string[]) => { const run = spawnSync(blender!, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", script, "--", ...args], { encoding: "utf8", windowsHide: true }); assert.equal(run.status, 0, run.stdout + run.stderr); };
  python("animal", source);
  const value = parseAnimalRigPlan({ ...plan(), front: "pos-x" }), before = hash(source);
  const execute = createGraphicsAstraExecutor({ workerFactory: () => { throw Error("Claude must not start"); } });
  const rig = await execute(taskArgs(root, source, blender!, "R02", rigSettings(value)));
  assert.equal(hash(source), before);
  const report = read(path.join(root, rig.files.find(file => file.kind === "report")!.path));
  assert.match(rig.warnings!.join("\n"), /작은 조각 1개/, "the loose eye is attached as one piece");
  assert.equal(report.passed, true); assert.deepEqual(Object.keys(report.rigFeatures).sort(), ["ears", "tail"]);
  // The same step a video or text clip uses, with a scripted author instead of Claude.
  const rigFile = path.join(root, rig.files[0].path), clip = taskArgs(root, rigFile, blender!, "N05", { clipName: "Idle", duration: 1, fps: 30, sourceVersionId: "rig-1" });
  clip.inputs = [{ ...clip.inputs[0], id: "rig-1", role: "rig", files: [{ path: rig.files[0].path, kind: "blend", bytes: fs.statSync(rigFile).size, sha256: hash(rigFile) }] }];
  clip.task.inputVersionIds = ["rig-1"]; clip.task.localOnly = false; clip.task.instruction = "idle"; clip.object.accepted = { "rig:main": "rig-1" };
  const animated = await createGraphicsAstraExecutor({ workerFactory: () => ({ probe: async () => { throw Error("no probe"); }, run: async (task: any) => {
    fs.mkdirSync(path.join(task.run.workspace, "outputs"), { recursive: true }); python("action", path.join(task.run.workspace, "source.blend"), path.join(task.run.workspace, "outputs/asset.blend"));
    return { result: { status: "completed", summary: "scripted", blendPath: "outputs/asset.blend", warnings: [] } };
  } }) as any })(clip);
  assert.equal(animated.role, "animation"); assert.equal(animated.slot, "Idle");
});
