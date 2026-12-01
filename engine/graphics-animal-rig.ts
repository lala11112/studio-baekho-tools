import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import type { AnimalRigPlan } from "../shared/graphics-animal-rig";

export type AnimalRigArgs = { blenderPath: string; workerPath: string; preparedBlend: string; preparedSha256: string; plan: AnimalRigPlan;
  folder: string; outputBlend: string; signal: AbortSignal; onProgress: (message: string) => void };
export type AnimalRigResult = { controlBlend: string; warnings: string[] };
type RunBlender = (binary: string, args: string[], options: { hidden: boolean; log: string; signal: AbortSignal }) => Promise<void>;
const hashFile = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const labels: Record<string, string> = {
  "place-skeleton": "Auto-Rig Pro 뼈대를 확인한 관절 위치에 맞춥니다.", "match-control-rig": "움직임 제어용 리그를 만듭니다.",
  "bind-weights": "모델과 뼈를 연결하고 가중치를 계산합니다.", "read-weights": "게임용 뼈대에 쓸 가중치를 정리합니다.",
};

/** Auto-Rig Pro needs Blender's interface context, so its window is started hidden. Nothing clicks or types in it. */
const runBlender: RunBlender = (binary, args, options) => new Promise((resolve, reject) => {
  options.signal.throwIfAborted();
  const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'", hidden = options.hidden && process.platform === "win32";
  const script = `$p = Start-Process -FilePath ${quote(binary)} -ArgumentList @(${args.map(value => quote('"' + value.replaceAll('"', '\\"') + '"')).join(",")}) -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput ${quote(options.log)} -RedirectStandardError ${quote(options.log + ".err")}; exit $p.ExitCode`;
  const child = spawn(hidden ? "powershell.exe" : binary, hidden ? ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")] : args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
  let tail = "", done = false;
  const stop = () => { if (process.platform === "win32" && child.pid) spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); else child.kill("SIGKILL"); };
  const finish = (error?: Error) => { if (done) return; done = true; clearTimeout(timer); options.signal.removeEventListener("abort", abort); error ? reject(error) : resolve(); };
  const abort = () => { stop(); finish(Error("리깅을 중지했습니다.")); };
  const timer = setTimeout(() => { stop(); finish(Error("리깅 시간이 초과됐습니다.")); }, 15 * 60_000);
  options.signal.addEventListener("abort", abort, { once: true });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { tail = (tail + chunk).slice(-3000); });
  child.on("error", finish);
  child.on("close", code => finish(code === 0 ? undefined : Error(`리깅 Blender 실행이 끝나지 않았습니다(${code}). ${tail.slice(-600)}`)));
});

export function animalRigWarnings(report: any): string[] {
  return [
    `Auto-Rig Pro ${report.addonVersion ?? ""}로 이 PC에서 만들었습니다. 게임용 뼈 ${report.bones}개. Claude 호출·유료 서비스 없음.`.replace("  ", " "),
    ...(report.attachedPieces ? [`눈·수염처럼 떨어져 있는 작은 조각 ${report.attachedPieces}개는 가장 가까운 부위에 붙어 움직입니다.`] : []),
    ...(report.nearestWeightVertices ? [`가중치를 만들지 못한 정점 ${report.nearestWeightVertices}개는 가장 가까운 부위를 따라 움직입니다.`] : []),
    "관절을 크게 굽힌 모습과 Unity 재생은 검사하지 않았습니다. 3D로 확인하고 사용하세요.",
  ];
}

export async function runGraphicsAnimalRig(args: AnimalRigArgs, dependencies: { runBlender?: RunBlender } = {}): Promise<AnimalRigResult> {
  const { folder, plan } = args, run = dependencies.runBlender ?? runBlender, nonce = randomUUID();
  const reports = { rig: path.join(folder, "rig-report.json"), assemble: path.join(folder, "assemble-report.json") };
  const skin = path.join(folder, "skin.json"), controlBlend = path.join(folder, "control-rig.blend"), source = path.join(folder, "source.blend");
  if (fs.existsSync(folder) && fs.readdirSync(folder).length) throw Error("완료 기록 없는 기존 리깅 출력이 있습니다. 새 작업으로 다시 준비하세요.");
  if (!fs.existsSync(args.workerPath)) throw Error("동물 리깅 스크립트가 없습니다.");
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(args.preparedBlend, source, fs.constants.COPYFILE_EXCL);
  if (hashFile(source) !== args.preparedSha256) throw Error("준비한 원본이 바뀌었습니다.");
  const base = { schemaVersion: 1, nonce, sourceBlend: source, sourceSha256: args.preparedSha256, skin, body: plan.body, front: plan.front, ears: plan.ears, tail: plan.tail, size: plan.size, markers: plan.markers };
  const finished = (mode: "rig" | "assemble") => {
    let report: any;
    try { report = JSON.parse(fs.readFileSync(reports[mode], "utf8")); } catch { throw Error("리깅 결과 기록이 없습니다. Blender와 Auto-Rig Pro 설치를 확인하세요."); }
    if (report.nonce !== nonce || report.mode !== mode || report.paidSubmissions !== 0 || report.modelTurns !== 0 || report.osInputUsed !== false) throw Error("리깅 결과 기록이 이번 요청과 다릅니다.");
    if (report.ok !== true) throw Error(typeof report.error === "string" && report.error ? report.error : "리깅을 완료하지 못했습니다.");
    return report;
  };
  const timer = setInterval(() => {
    try { const step = labels[JSON.parse(fs.readFileSync(reports.rig, "utf8")).currentStep]; if (step) args.onProgress(step); } catch { /* the report is being written */ }
  }, 1500);
  try {
    args.onProgress("Auto-Rig Pro로 리깅합니다. Claude 호출과 유료 서비스 사용은 없습니다.");
    const rigSpec = path.join(folder, "rig-request.json");
    fs.writeFileSync(rigSpec, JSON.stringify({ ...base, mode: "rig", report: reports.rig, controlBlend }), { flag: "wx" });
    await run(args.blenderPath, ["--factory-startup", "--python", args.workerPath, "--", rigSpec], { hidden: true, log: path.join(folder, "rig.log"), signal: args.signal });
  } finally { clearInterval(timer); }
  args.signal.throwIfAborted();
  const rig = finished("rig");
  if (rig.skinSha256 !== hashFile(skin) || rig.controlSha256 !== hashFile(controlBlend)) throw Error("리깅 중간 결과가 기록과 다릅니다.");
  const staged = path.join(folder, "asset.blend"), assembleSpec = path.join(folder, "assemble-request.json");
  fs.writeFileSync(assembleSpec, JSON.stringify({ ...base, mode: "assemble", report: reports.assemble, skinSha256: rig.skinSha256, output: staged }), { flag: "wx" });
  args.onProgress("원본 모델에 게임용 뼈대와 가중치를 연결합니다.");
  await run(args.blenderPath, ["--background", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1", "--python", args.workerPath, "--", assembleSpec], { hidden: false, log: path.join(folder, "assemble.log"), signal: args.signal });
  args.signal.throwIfAborted();
  if (finished("assemble").outputSha256 !== hashFile(staged) || hashFile(source) !== args.preparedSha256 || hashFile(args.preparedBlend) !== args.preparedSha256) throw Error("리깅 결과 또는 원본이 기록과 다릅니다.");
  fs.copyFileSync(staged, args.outputBlend, fs.constants.COPYFILE_EXCL);
  fs.rmSync(staged); fs.rmSync(source);
  const warnings = animalRigWarnings(rig);
  fs.writeFileSync(path.join(folder, "result.json"), JSON.stringify({ outputSha256: hashFile(args.outputBlend), controlSha256: rig.controlSha256, warnings }), { flag: "wx" });
  return { controlBlend, warnings };
}

/** Reads a finished run again without starting Blender; undefined when it never completed. */
export function savedGraphicsAnimalRig(folder: string, outputBlend: string): AnimalRigResult | undefined {
  const file = path.join(folder, "result.json"), controlBlend = path.join(folder, "control-rig.blend");
  if (!fs.existsSync(file) || !fs.existsSync(outputBlend) || !fs.existsSync(controlBlend)) return undefined;
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  if (saved.outputSha256 !== hashFile(outputBlend) || saved.controlSha256 !== hashFile(controlBlend) || !Array.isArray(saved.warnings)) throw Error("저장된 리깅 결과가 바뀌었습니다.");
  return { controlBlend, warnings: saved.warnings };
}
