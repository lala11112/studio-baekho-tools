import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { isGraphicsClipName, isGraphicsProductionFile, retargetSlots } from "../shared/graphics";
import type { AssetVersion, GraphicsFile } from "../shared/graphics";
import type { HumanBoneBinding } from "../shared/graphics-rig";
import type { GraphicsNativeArgs, GraphicsNativeResult } from "./graphics-native";

type Args = Pick<GraphicsNativeArgs, "projectRoot" | "object" | "task" | "inputs">;
type RunBlender = (binary: string, args: string[], signal: AbortSignal) => Promise<void>;
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const fileHash = (file: string) => hash(fs.readFileSync(file));
const relative = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/");
const inside = (root: string, file: string) => {
  const rel = path.relative(root, file);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
};
const outputs = ["asset.blend", "asset.fbx", "asset.glb"] as const;
function verified(root: string, file: GraphicsFile) {
  const actual = path.resolve(root, file.path);
  if (!inside(root, actual) || !fs.existsSync(actual) || !inside(root, fs.realpathSync(actual)) || !fs.statSync(actual).isFile() ||
    file.bytes !== fs.statSync(actual).size || file.sha256 !== fileHash(actual)) throw Error("동작 옮기기 원본의 경로·크기·해시가 다릅니다.");
  return actual;
}
function directory(root: string, output: string) {
  if (!inside(root, output)) throw Error("동작 옮기기 출력이 프로젝트 밖입니다.");
  let ancestor = output;
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const actual = fs.realpathSync(ancestor);
  if (actual !== root && !inside(root, actual)) throw Error("동작 옮기기 출력 경로 연결이 프로젝트 밖입니다.");
  fs.mkdirSync(output, { recursive: true });
  if (!inside(root, fs.realpathSync(output))) throw Error("동작 옮기기 출력 경로가 프로젝트 밖입니다.");
}
const native = (version: AssetVersion, order: string[]) =>
  order.map(ext => version.files.find(file => isGraphicsProductionFile(file) && file.path.toLowerCase().endsWith("." + ext))).find(Boolean);

/** Verifies frozen acceptance and bytes without opening Blender or invoking an AI/service. */
export function prepareGraphicsRetarget(args: Args) {
  const { task } = args, accepted = task.objectSnapshot?.accepted;
  if (task.taskId !== "N10" || task.objectId !== args.object.id) throw Error("동작 옮기기 N10의 대상이 다릅니다.");
  if (!isGraphicsClipName(task.settings.clipName)) throw Error("정확한 클립 이름을 100자 이내로 입력하세요.");
  if (new Set(task.inputVersionIds).size !== task.inputVersionIds.length || args.inputs.length !== task.inputVersionIds.length ||
    args.inputs.some(input => !task.inputVersionIds.includes(input.id) || input.objectId !== args.object.id)) throw Error("고정된 동작 옮기기 입력 목록이 다릅니다.");
  const rig = args.inputs.find(input => input.role === "rig");
  if (!rig || accepted?.[`rig:${rig.slot}`] !== rig.id) throw Error("이 대상에서 채택한 리그가 필요합니다.");
  const motion = args.inputs.find(input => input.id === task.settings.retargetMotionVersionId && input.slot === retargetSlots.motion);
  if (!motion) throw Error("옮길 동작 파일을 선택하세요.");
  const reference = task.settings.retargetReferenceVersionId
    ? args.inputs.find(input => input.id === task.settings.retargetReferenceVersionId && input.slot === retargetSlots.reference) : undefined;
  if (task.settings.retargetReferenceVersionId && !reference) throw Error("선택한 기준 캐릭터 파일을 찾을 수 없습니다.");
  if (args.inputs.length !== (reference ? 3 : 2)) throw Error("동작 옮기기 입력은 리그·동작·기준 캐릭터만 사용할 수 있습니다.");
  const root = fs.realpathSync(args.projectRoot);
  for (const input of args.inputs) for (const file of input.files) verified(root, file);
  // An automatic rig's editable file holds control rigs; its exported FBX is the game skeleton.
  const target = native(rig, rig.autoRig ? ["fbx"] : ["blend", "fbx", "glb"]), source = native(motion, ["fbx", "blend", "glb"]), base = reference && native(reference, ["fbx", "blend", "glb"]);
  if (!target || !source || reference && !base) throw Error("동작 옮기기에는 BLEND·FBX·GLB 원본이 필요합니다.");
  const fps = Number(task.settings.fps ?? 30);
  if (![24, 30, 60].includes(fps)) throw Error("프레임 속도는 24·30·60 중에서 선택하세요.");
  return { root, rig, motion, reference, target, source, base, fps, inPlace: task.settings.rootMotion !== true, clipName: String(task.settings.clipName) };
}

const runBlender: RunBlender = async (binary, args, signal) => {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let tail = "", done = false;
    const finish = (error?: Error) => {
      if (done) return; done = true; clearTimeout(timer); signal.removeEventListener("abort", abort);
      error ? reject(error) : resolve();
    };
    const abort = () => { child.kill(); finish(Error("동작 옮기기를 중지했습니다.")); };
    const timer = setTimeout(() => { child.kill(); finish(Error("동작 옮기기 시간이 초과됐습니다.")); }, 20 * 60_000);
    signal.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", chunk => { tail = (tail + chunk).slice(-4000); });
    child.stderr.on("data", chunk => { tail = (tail + chunk).slice(-4000); });
    child.on("error", finish); child.on("close", code => finish(code === 0 ? undefined : Error(`동작 옮기기 Blender 실행 실패: ${tail}`)));
    if (signal.aborted) abort();
  });
};

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
/** Measured differences in plain words. A measurement is never reported as an exact Unity Humanoid match. */
export function retargetWarnings(report: any): string[] {
  const feet = Object.values(report.quality.feet) as any[], limbs = Object.entries(report.quality.limbDirectionDegrees) as [string, any][];
  const legs = Math.max(...limbs.filter(([name]) => /Leg$/.test(name)).map(([, value]) => value.mean)), arms = Math.max(...limbs.filter(([name]) => /Arm$/.test(name)).map(([, value]) => value.max));
  const planted = feet.reduce((sum, foot) => sum + foot.plantedFrames, 0), slide = Math.max(...feet.map(foot => foot.targetSlideCm)), original = Math.max(...feet.map(foot => foot.sourceSlideCm));
  const sunk = Math.max(...feet.map(foot => foot.belowGroundCm)), lifted = Math.max(...feet.map(foot => foot.plantedHeightErrorCm));
  return [
    `${report.frames}프레임 · 몸 크기 ${report.scale.toFixed(2)}배로 옮겼습니다. 팔 방향 차이 최대 ${arms.toFixed(1)}°, 다리 방향 차이 평균 ${legs.toFixed(1)}°.`,
    planted ? `땅을 딛는 동안 발 미끄러짐 ${slide.toFixed(1)}cm(원본 ${original.toFixed(1)}cm).` : "원본에서 발이 땅에 멈춘 구간을 찾지 못해 발 미끄러짐은 비교하지 못했습니다.",
    ...(legs > 12 ? ["원본과 다리 비율이 달라 무릎을 더 굽히거나 폈습니다. 앉거나 발을 크게 드는 구간을 확인하세요."] : []),
    ...(report.pelvisLowered > .05 || report.pelvisRaised > .05 ? ["발이 땅에 닿도록 골반 높이를 조절한 구간이 있습니다."] : []),
    ...(sunk > 1 || lifted > 1 ? [`발 높이가 최대 ${Math.max(sunk, lifted).toFixed(1)}cm 어긋난 구간이 있습니다.`] : []),
    ...(report.quality.suddenTurns.target > report.quality.suddenTurns.source ? ["원본보다 갑자기 돌아가는 관절이 있습니다. 재생해 확인하세요."] : []),
    ...(report.mutedConstraints.length ? [`리그 제약 ${report.mutedConstraints.length}개를 결과 파일에서만 껐습니다. 원본 리그는 그대로입니다.`] : []),
    ...(report.unmappedTarget.length ? [`동작 파일에 없는 관절 ${report.unmappedTarget.length}개는 기본 자세로 둡니다.`] : []),
    "손이 무기·몸에 닿는 위치와 Unity 재생은 검사하지 않았습니다. 재생해 보고 채택하세요. GPT·유료 생성 없음.",
  ];
}
function validReport(report: any, expected: { nonce: string; clipName: string; fps: number; bones?: HumanBoneBinding[] }) {
  const quality = report.quality, feet = quality?.feet, limbs = quality?.limbDirectionDegrees;
  return report.schemaVersion === 1 && report.nonce === expected.nonce && report.clipName === expected.clipName && report.fps === expected.fps &&
    Number.isInteger(report.frames) && report.frames >= 2 && report.frames <= 3000 && finite(report.scale) && report.scale > 0 &&
    [report.pelvisLowered, report.pelvisRaised, report.maximumShortfall, quality?.suddenTurns?.source, quality?.suddenTurns?.target].every(finite) &&
    Array.isArray(report.mutedConstraints) && Array.isArray(report.unmappedTarget) &&
    ["Left", "Right"].every(side => ["plantedFrames", "sourceSlideCm", "targetSlideCm", "plantedHeightErrorCm", "belowGroundCm"].every(key => finite(feet?.[side]?.[key])) &&
      ["UpperArm", "LowerArm", "UpperLeg", "LowerLeg"].every(part => finite(limbs?.[side + part]?.mean) && finite(limbs?.[side + part]?.max))) &&
    report.mapping && typeof report.mapping === "object" &&
    Object.entries(report.mapping).every(([human, pair]) => Array.isArray(pair) && pair.length === 2 && (!expected.bones || expected.bones.some(b => b.humanName === human && b.boneName === pair[1])));
}

export function createGraphicsRetargetExecutor(dependencies: { runBlender?: RunBlender } = {}) {
  const active = new Set<string>();
  return async (args: GraphicsNativeArgs): Promise<GraphicsNativeResult> => {
    args.signal.throwIfAborted();
    const input = prepareGraphicsRetarget(args), { root } = input;
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(args.task.id)) throw Error("동작 옮기기 작업 식별자가 잘못됐습니다.");
    const bones = args.task.unityRigContract?.humanBones.length ? args.task.unityRigContract.humanBones : undefined;
    if (bones && new Set(bones.map(b => b.humanName)).size !== bones.length) throw Error("리그 본 매핑이 중복됐습니다.");
    const output = path.join(root, "graphics/jobs", args.task.id, "retarget"), checkpoint = path.join(output, "checkpoint.json"), key = output.toLowerCase();
    const identity = hash(JSON.stringify({ requestHash: args.task.requestHash, target: input.target, source: input.source, base: input.base, fps: input.fps, inPlace: input.inPlace, clipName: input.clipName, bones }));
    if (active.has(key)) throw Error("이 동작 옮기기가 이미 실행 중입니다.");
    active.add(key);
    let staging: string | undefined;
    try {
      const missing = "완료 기록 없는 동작 옮기기는 복구에서 새로 실행하지 않습니다. 기존 원본과 출력을 보존합니다.";
      if (args.recoveryOnly && !fs.existsSync(checkpoint)) throw Error(missing);
      directory(root, output);
      if (fs.existsSync(checkpoint)) {
        const saved = JSON.parse(fs.readFileSync(checkpoint, "utf8"));
        if (saved.identity !== identity || !Array.isArray(saved.files)) throw Error("저장된 동작 옮기기 요청이 다릅니다. 덮어쓰지 않습니다.");
        for (const file of saved.files) verified(root, file);
        if (JSON.stringify(saved.result.files) !== JSON.stringify(saved.files.map(({ path, kind }: GraphicsFile) => ({ path, kind })))) throw Error("저장된 동작 옮기기 파일 목록이 다릅니다.");
        return saved.result;
      }
      if (fs.readdirSync(output).length) throw Error("완료 기록 없는 기존 동작 옮기기 출력이 있습니다. 덮어쓰지 않고 보존합니다.");
      if (!fs.existsSync(args.blenderPath)) throw Error("설정된 Blender 실행 파일이 없습니다.");
      const script = path.join(args.resources, "blender/graphics_retarget.py");
      if (!fs.existsSync(script)) throw Error("동작 옮기기 스크립트가 없습니다.");
      // Short private paths avoid Blender's native Windows path limit and isolate FBX embedded texture extraction.
      staging = fs.mkdtempSync(path.join(os.tmpdir(), "ps-grt-"));
      const out = path.join(staging, "output"), reportPath = path.join(staging, "report.json"), specPath = path.join(staging, "request.json"); fs.mkdirSync(out);
      const copy = (name: string, file: GraphicsFile, version: AssetVersion) => {
        const folder = path.join(staging!, name); fs.mkdirSync(folder);
        // Companion textures keep their names beside the model so external image links still resolve.
        for (const item of version.files.filter(isGraphicsProductionFile)) if (item === file || !/\.(blend|fbx|glb|obj|stl|json|png\.json)$/i.test(item.path)) {
          const to = path.join(folder, path.basename(item.path));
          if (!fs.existsSync(to)) fs.copyFileSync(verified(root, item), to, fs.constants.COPYFILE_EXCL);
        }
        return path.join(folder, path.basename(file.path));
      };
      const nonce = hash(identity + Math.random()).slice(0, 32);
      fs.writeFileSync(specPath, JSON.stringify({ schemaVersion: 1, nonce, target: copy("target", input.target, input.rig), targetSha256: input.target.sha256,
        motion: copy("motion", input.source, input.motion), motionSha256: input.source.sha256, ...(input.base ? { reference: copy("reference", input.base, input.reference!) } : {}),
        ...(bones ? { humanBones: bones } : {}), clipName: input.clipName, fps: input.fps, inPlace: input.inPlace, output: out, report: reportPath }));
      args.onProgress("동작을 이 캐릭터의 뼈대로 옮기고 발 위치를 맞추는 중입니다. GPT 호출·유료 서비스 사용은 없습니다.");
      await (dependencies.runBlender ?? runBlender)(args.blenderPath, ["--background", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1", "--python", script, "--", specPath], args.signal);
      args.signal.throwIfAborted(); prepareGraphicsRetarget(args);
      const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
      if (report.nonce !== nonce) throw Error("동작 옮기기 결과 기록이 이번 요청과 다릅니다.");
      if (report.ok !== true) throw Error(typeof report.error === "string" ? report.error : "동작을 옮기지 못했습니다.");
      if (!validReport(report, { nonce, clipName: input.clipName, fps: input.fps, bones })) throw Error("동작 옮기기 검사 기록이 완전하지 않습니다.");
      for (const name of outputs) {
        const file = path.join(out, name), stat = fs.statSync(file);
        if (!stat.isFile() || !stat.size || report.files?.[name]?.bytes !== stat.size || report.files[name].sha256 !== fileHash(file)) throw Error("동작 옮기기 출력 파일이 기록과 다릅니다.");
      }
      const glb = fs.readFileSync(path.join(out, "asset.glb"));
      if (glb.length < 20 || glb.toString("ascii", 0, 4) !== "glTF" || glb.readUInt32LE(8) !== glb.length) throw Error("미리보기 GLB가 손상됐습니다.");
      for (const name of outputs) fs.copyFileSync(path.join(out, name), path.join(output, name), fs.constants.COPYFILE_EXCL);
      fs.writeFileSync(path.join(output, "retarget.json"), JSON.stringify({ ...report, identity, sources: { rig: input.rig.id, motion: input.motion.id, reference: input.reference?.id } }, null, 2), { flag: "wx" });
      const files: GraphicsFile[] = [...outputs, "retarget.json"].map(name => ({ path: relative(root, path.join(output, name)), kind: name.endsWith(".blend") ? "blend" : name.endsWith(".json") ? "report" : "model",
        sha256: fileHash(path.join(output, name)), bytes: fs.statSync(path.join(output, name)).size }));
      const result: GraphicsNativeResult = { files: files.map(({ path, kind }) => ({ path, kind })), role: "animation", slot: input.clipName, label: `${input.clipName} · 옮긴 동작`,
        warnings: retargetWarnings(report), usage: { localOnly: true, modelTurns: 0, paidSubmissions: 0 } };
      const fd = fs.openSync(checkpoint, "wx");
      try { fs.writeFileSync(fd, JSON.stringify({ schemaVersion: 1, identity, files, result }, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      return result;
    } finally {
      active.delete(key);
      if (staging && path.dirname(staging) === path.resolve(os.tmpdir()) && path.basename(staging).startsWith("ps-grt-")) fs.rmSync(staging, { recursive: true, force: true });
    }
  };
}
export const executeGraphicsRetarget = createGraphicsRetargetExecutor();
