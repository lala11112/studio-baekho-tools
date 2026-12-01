import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createGraphicsRetargetExecutor, prepareGraphicsRetarget, retargetWarnings } from "../engine/graphics-retarget";
import type { GraphicsNativeArgs } from "../engine/graphics-native";
import { creationInstructionUse, creationTaskId, defaultCreation } from "../shared/graphics-creation";
import { findGraphicsTask } from "../shared/graphics-catalog";
import { getJourneyReadiness } from "../shared/graphics-journey";

const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const measured = () => ({ limbDirectionDegrees: Object.fromEntries(["Left", "Right"].flatMap(s => ["UpperArm", "LowerArm", "UpperLeg", "LowerLeg"].map(p => [s + p, { mean: 0.1, max: 0.2 }]))),
  feet: Object.fromEntries(["Left", "Right"].map(s => [s, { plantedFrames: 4, sourceSlideCm: 1, targetSlideCm: 1.1, plantedHeightErrorCm: 0, belowGroundCm: 0 }])), suddenTurns: { source: 0, target: 0 } });
function fixture(t: any) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graphics-retarget-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const version = (id: string, role: any, slot: string, file: string) => {
    fs.writeFileSync(path.join(root, file), `original ${id}`);
    return { id, objectId: "object", role, slot, label: id, createdAt: "test", sourceVersionIds: [], provenance: { type: "import" as const }, warnings: [],
      files: [{ path: file, kind: "model", sha256: sha(`original ${id}`), bytes: Buffer.byteLength(`original ${id}`) }] };
  };
  const accepted = { "rig:main": "rig-v1" };
  const args: GraphicsNativeArgs = { projectRoot: root, workspacePath: path.join(root, "graphics/workspace.json"), blenderPath: process.execPath,
    resources: path.resolve("integrations"), signal: new AbortController().signal, onProgress: () => {},
    object: { id: "object", name: "Boss", kind: "character", createdAt: "test", selectedTasks: [], instruction: "", settings: {}, references: [], accepted },
    task: { id: "move-task", objectId: "object", taskId: "N10", createdAt: "test", updatedAt: "test", status: "running", instruction: "", requestHash: "frozen",
      settings: { clipName: "Walk", retargetMotionVersionId: "motion-v1", fps: 30, rootMotion: false },
      inputVersionIds: ["rig-v1", "motion-v1"], outputVersionIds: [], backendJobIds: [], message: "", localOnly: true,
      objectSnapshot: { name: "Boss", kind: "character", references: [], accepted } },
    inputs: [version("rig-v1", "rig", "main", "rig.blend"), version("motion-v1", "design", "retarget-motion", "walk.fbx")] };
  let runs = 0, change = (_report: any, _spec: any) => {}, spec: any;
  const runBlender = async (_binary: string, command: string[]) => {
    runs++;
    assert(command.includes("--disable-autoexec")); assert(command.includes("--python-exit-code"));
    spec = JSON.parse(fs.readFileSync(command.at(-1)!, "utf8"));
    assert.equal(sha(fs.readFileSync(spec.target)), spec.targetSha256); assert.equal(sha(fs.readFileSync(spec.motion)), spec.motionSha256);
    assert(!spec.target.startsWith(root) && !spec.motion.startsWith(root), "Blender opens copies only");
    const glb = Buffer.alloc(24); glb.write("glTF", 0, "ascii"); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(24, 8);
    const contents: Record<string, Buffer> = { "asset.blend": Buffer.from("blend"), "asset.fbx": Buffer.from("fbx"), "asset.glb": glb };
    for (const [name, bytes] of Object.entries(contents)) fs.writeFileSync(path.join(spec.output, name), bytes);
    const report: any = { schemaVersion: 1, nonce: spec.nonce, ok: true, clipName: spec.clipName, frames: 31, fps: spec.fps, seconds: 1, scale: 0.5, unreachable: 0, maximumShortfall: 0, pelvisLowered: 0, pelvisRaised: 0,
      mapping: { Hips: ["mixamorig:Hips", "pelvis"] }, unmappedTarget: [], mutedConstraints: [], quality: measured(),
      files: Object.fromEntries(Object.entries(contents).map(([name, bytes]) => [name, { sha256: sha(bytes), bytes: bytes.length }])) };
    change(report, spec);
    fs.writeFileSync(spec.report, JSON.stringify(report));
  };
  return { root, args, version, runBlender, execute: createGraphicsRetargetExecutor({ runBlender }), count: () => runs, spec: () => spec, alter: (fn: typeof change) => { change = fn; } };
}

test("N10 is a local task reached from the animation step and needs no instruction", () => {
  const task = findGraphicsTask("N10")!;
  assert.equal(task.executor, "local"); assert.equal(task.status, "ready"); assert.match(task.reason!, /Unity Humanoid 일치는 검사하지 않습니다/);
  const spec = defaultCreation("character"); spec.stageSettings.animation!.values.animationMode = "retarget";
  assert.equal(creationTaskId(spec, "animation"), "N10"); assert.equal(creationInstructionUse("N10", {}).used, false);
});

test("N10 readiness asks for the rig and the motion file, and ignores ordinary images", t => {
  const f = fixture(t), spec = defaultCreation("character"); spec.stageSettings.animation!.values.animationMode = "retarget";
  const workspace = (accepted: Record<string, string>): any => ({ projectId: "p", objects: [{ ...f.args.object, accepted }], versions: f.args.inputs, tasks: [], deliveries: [] });
  const problems = (accepted: Record<string, string>) => getJourneyReadiness(workspace(accepted), "object", spec, { stage: "animation" } as any).problems.map(p => p.reason).join("\n");
  assert.match(problems({}), /리그/); assert.match(problems({ "rig:main": "rig-v1" }), /옮길 동작 파일/);
  spec.stageSettings.animation!.values.retargetMotionVersionId = "motion-v1";
  assert.doesNotMatch(problems({ "rig:main": "rig-v1" }), /옮길 동작 파일/);
  f.args.inputs[1].slot = "main";
  assert.match(problems({ "rig:main": "rig-v1" }), /옮길 동작 파일/);
});

test("N10 requires the adopted rig, the picked motion and exact frozen inputs before Blender opens", async t => {
  const f = fixture(t);
  const refused = async (edit: (a: GraphicsNativeArgs) => void, text: RegExp) => {
    const a = { ...structuredClone({ ...f.args, signal: undefined, onProgress: undefined }), signal: f.args.signal, onProgress: f.args.onProgress } as any as GraphicsNativeArgs; edit(a);
    assert.throws(() => prepareGraphicsRetarget(a), text); await assert.rejects(f.execute(a), text);
  };
  await refused(a => { delete a.task.objectSnapshot!.accepted["rig:main"]; }, /채택한 리그/);
  await refused(a => { delete a.task.settings.retargetMotionVersionId; }, /동작 파일/);
  await refused(a => { a.inputs[1].slot = "main"; }, /동작 파일/);
  await refused(a => { a.inputs[1].objectId = "other"; }, /입력 목록/);
  await refused(a => { a.task.settings.retargetReferenceVersionId = "gone"; }, /기준 캐릭터/);
  await refused(a => { a.task.settings.clipName = "a/b"; }, /클립 이름/);
  await refused(a => { a.task.settings.fps = 31; }, /프레임/);
  await refused(a => { a.inputs[0].files[0].sha256 = "0".repeat(64); }, /해시/);
  await refused(a => { a.inputs[0].autoRig = {} as any; }, /BLEND·FBX·GLB/);
  assert.equal(f.count(), 0);
});

test("a moved motion keeps originals, states its differences and is reused after a restart", async t => {
  const f = fixture(t), before = f.args.inputs.map(v => sha(fs.readFileSync(path.join(f.root, v.files[0].path))));
  f.args.inputs.push(f.version("base-v1", "design", "retarget-reference", "base.fbx")); f.args.task.inputVersionIds.push("base-v1"); f.args.task.settings.retargetReferenceVersionId = "base-v1";
  f.args.task.unityRigContract = { humanBones: [{ boneName: "pelvis", humanName: "Hips" }] } as any;
  const result = await f.execute(f.args);
  assert.equal(result.role, "animation"); assert.equal(result.slot, "Walk");
  assert.deepEqual(result.files.map(x => [path.basename(x.path), x.kind]), [["asset.blend", "blend"], ["asset.fbx", "model"], ["asset.glb", "model"], ["retarget.json", "report"]]);
  assert.deepEqual(result.usage, { localOnly: true, modelTurns: 0, paidSubmissions: 0 });
  assert.equal(f.spec().inPlace, true); assert.deepEqual(f.spec().humanBones, [{ boneName: "pelvis", humanName: "Hips" }]); assert.match(f.spec().reference, /base\.fbx$/);
  assert.match(result.warnings.join("\n"), /Unity 재생은 검사하지 않았습니다/);
  assert.deepEqual(f.args.inputs.slice(0, 2).map(v => sha(fs.readFileSync(path.join(f.root, v.files[0].path)))), before);
  assert.deepEqual(await createGraphicsRetargetExecutor({ runBlender: f.runBlender })({ ...f.args, recoveryOnly: true }), result); assert.equal(f.count(), 1);
  fs.appendFileSync(path.join(f.root, result.files[1].path), "changed");
  await assert.rejects(f.execute({ ...f.args, recoveryOnly: true }), /해시/); assert.equal(f.count(), 1);
});

test("a refused, incomplete or foreign result is never registered", async t => {
  const cases: [string, (report: any, spec: any) => void, RegExp][] = [
    ["reason", r => { r.ok = false; r.error = "대상 리그에서 필요한 뼈를 찾지 못했습니다: LeftHand"; }, /LeftHand/],
    ["nonce", r => { r.nonce = "other"; }, /이번 요청/],
    ["clip", r => { r.clipName = "Run"; }, /검사 기록/],
    ["quality", r => { delete r.quality.feet.Left; }, /검사 기록/],
    ["nan", r => { r.quality.limbDirectionDegrees.LeftUpperLeg.mean = null; }, /검사 기록/],
    ["bytes", (_r, s) => fs.appendFileSync(path.join(s.output, "asset.fbx"), "x"), /출력 파일/],
    ["glb", (r, s) => { fs.writeFileSync(path.join(s.output, "asset.glb"), "not a glb file at all!!!"); r.files["asset.glb"] = { sha256: sha("not a glb file at all!!!"), bytes: 24 }; }, /GLB/],
  ];
  for (const [name, edit, text] of cases) {
    const f = fixture(t); f.alter(edit);
    await assert.rejects(f.execute(f.args), text, name);
    assert.deepEqual(fs.readdirSync(path.join(f.root, "graphics/jobs/move-task/retarget")), [], name);
  }
  const f = fixture(t); f.args.task.unityRigContract = { humanBones: [{ boneName: "hips_bone", humanName: "Hips" }] } as any;
  await assert.rejects(f.execute(f.args), /검사 기록/, "a bone outside the contract");
});

test("N10 saved-only recovery never creates folders or opens Blender", async t => {
  const f = fixture(t);
  await assert.rejects(f.execute({ ...f.args, recoveryOnly: true }), /새로 실행하지 않습니다/);
  assert.equal(f.count(), 0); assert.equal(fs.existsSync(path.join(f.root, "graphics")), false);
});

test("measured differences are said in plain words only when they matter", () => {
  const base: any = { frames: 31, scale: 0.5, pelvisLowered: 0, pelvisRaised: 0, unmappedTarget: [], mutedConstraints: [], quality: measured() };
  assert.equal(retargetWarnings(base).length, 3);
  const worse = structuredClone(base); worse.quality.limbDirectionDegrees.LeftUpperLeg.mean = 20; worse.pelvisRaised = .2; worse.quality.feet.Left.belowGroundCm = 3; worse.quality.suddenTurns.target = 2; worse.mutedConstraints = ["a:b"]; worse.unmappedTarget = ["LeftToes"];
  const text = retargetWarnings(worse).join("\n");
  for (const part of [/다리 비율/, /골반 높이/, /3\.0cm/, /갑자기/, /제약 1개/, /관절 1개/]) assert.match(text, part);
  const still = structuredClone(base); for (const foot of Object.values(still.quality.feet) as any[]) foot.plantedFrames = 0;
  assert.match(retargetWarnings(still).join("\n"), /비교하지 못했습니다/);
});

test("the real script moves motions between naming schemes, sizes and axes and refuses unsafe files", { timeout: 600000 }, t => {
  const blender = process.env.PARTSMITH_TEST_BLENDER ?? "C:/Program Files/Blender Foundation/Blender 5.0/blender.exe";
  if (!fs.existsSync(blender)) return t.skip("Blender unavailable");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ps-retarget-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const result = spawnSync(blender, ["--background", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1", "--python", path.resolve("tests/graphics-retarget-fixture.py"), "--", root], { windowsHide: true, encoding: "utf8", maxBuffer: 64e6, timeout: 580000 });
  assert.equal(result.status, 0, (result.stdout + result.stderr).slice(-6000));
  const report = JSON.parse(fs.readFileSync(path.join(root, "result.json"), "utf8"));
  assert.equal(report.passed, true); assert.equal(report.checks.length, 21);
});
