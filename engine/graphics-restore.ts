import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { GraphicsWorkspace } from "../shared/graphics";
import type { Project } from "../shared/types";
import type { Store } from "./store";
import { parseJsonText } from "./json";

const MANIFEST = "graphics/workspace.json";
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;
/** A backup is data. Nothing that Windows could start is copied into the app's storage. */
const EXECUTABLE = /\.(exe|dll|com|scr|msi|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|lnk|url|hta|reg|cpl|jar)$/i;
const damaged = (detail: string) => new Error(`3D 작업 백업을 복원할 수 없습니다. ${detail} 기존 데이터는 바꾸지 않았습니다.`);

/** Streaming keeps the window responsive while large originals are checked. */
async function hashFile(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}
/** A path inside the backup. Leaving the backup is always refused; a missing file returns undefined. */
function backupFile(base: string, relative: unknown): string | undefined {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || relative.includes("\0")) throw damaged("잘못된 파일 경로가 있습니다.");
  const file = path.resolve(base, relative);
  if (!file.startsWith(base + path.sep)) throw damaged("백업 밖의 파일을 가리킵니다.");
  if (EXECUTABLE.test(file)) throw damaged(`지원하지 않는 파일 형식입니다: ${relative}`);
  if (!fs.existsSync(file)) return undefined;
  if (!fs.statSync(file).isFile() || !fs.realpathSync(file).startsWith(fs.realpathSync(base) + path.sep)) throw damaged("백업 밖의 파일을 가리킵니다.");
  return file;
}
/** Every regular file below graphics/, refusing links; executables are left behind. */
function graphicsFiles(base: string): string[] {
  const out: string[] = [];
  const walk = (relative: string) => {
    for (const entry of fs.readdirSync(path.join(base, relative), { withFileTypes: true })) {
      const child = `${relative}/${entry.name}`;
      if (entry.isSymbolicLink()) throw damaged(`연결 파일은 복원하지 않습니다: ${child}`);
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() && child !== MANIFEST && !EXECUTABLE.test(entry.name) && !entry.name.endsWith(".tmp")) { backupFile(base, child); out.push(child); }
    }
  };
  walk("graphics");
  return out;
}

export type GraphicsBackup = {
  workspace: GraphicsWorkspace; files: string[]; base: string;
  /** Version files that are missing or changed in the backup. Everything else is still restored. */
  problems: string[];
};

/**
 * Reads and fully verifies the GraphicsStudio part of a project backup without writing anything.
 * Returns undefined for backups made before GraphicsStudio existed.
 */
export async function readGraphicsBackup(project: Pick<Project, "id">, sourceDirectory: string): Promise<GraphicsBackup | undefined> {
  const base = path.resolve(sourceDirectory), manifest = path.join(base, MANIFEST);
  if (!fs.existsSync(manifest)) return undefined;
  if (fs.lstatSync(path.join(base, "graphics")).isSymbolicLink()) throw damaged("graphics 폴더가 연결 파일입니다.");
  if (fs.statSync(backupFile(base, MANIFEST)!).size > MAX_MANIFEST_BYTES) throw damaged("작업 기록이 너무 큽니다.");
  let w: GraphicsWorkspace;
  try { w = parseJsonText(fs.readFileSync(manifest, "utf8")) as GraphicsWorkspace; } catch { throw damaged("작업 기록을 읽을 수 없습니다."); }
  if (!w || typeof w !== "object" || w.schemaVersion !== 1 || w.projectId !== project.id || w.id !== project.id || !Number.isInteger(w.revision) ||
    ![w.objects, w.versions, w.tasks, w.deliveries].every(Array.isArray)) throw damaged("이 프로젝트의 작업 기록이 아닙니다.");
  for (const list of [w.objects, w.versions, w.tasks, w.deliveries] as { id: string }[][])
    if (list.some(item => !item || typeof item.id !== "string") || new Set(list.map(item => item.id)).size !== list.length) throw damaged("작업 기록의 ID가 잘못됐습니다.");
  const objects = new Set(w.objects.map(object => object.id)), files = new Set(graphicsFiles(base)), problems: string[] = [];
  for (const version of w.versions) {
    if (!objects.has(version.objectId) || !Array.isArray(version.files)) throw damaged("버전 기록이 잘못됐습니다.");
    let broken = 0;
    for (const entry of version.files) {
      const file = backupFile(base, entry?.path), relative = entry.path.replaceAll("\\", "/");
      if (file && fs.statSync(file).size === entry.bytes && (await hashFile(file)) === entry.sha256) { files.add(relative); continue; }
      // Changed bytes are never presented as the saved original; the engine then treats this file as missing.
      files.delete(relative); problems.push(relative); broken++;
    }
    if (broken) version.warnings = [...(version.warnings ?? []), `백업에서 파일 ${broken}개를 확인하지 못했습니다. 이 버전은 다시 가져오거나 다시 만들어야 합니다.`];
  }
  return { workspace: w, files: [...files], base, problems };
}

/**
 * Makes a restored workspace inert: nothing runs, nothing waits for an approval whose quote is
 * not part of the backup, and no Unity target or delivery of another PC stays active.
 * Objects, versions, acceptances, finished tasks and cost records are kept as they were.
 */
export function closeRestoredWork(workspace: GraphicsWorkspace, project: Pick<Project, "jobs">, now: string): GraphicsWorkspace {
  const w = structuredClone(workspace);
  for (const t of w.tasks) {
    if (t.runtimeApproval) {
      const { id, title, executionId, requestedAt } = t.runtimeApproval;
      t.runtimeApprovalHistory = [...(t.runtimeApprovalHistory ?? []), { id, title, executionId, requestedAt, answeredAt: now, decision: "interrupted" as const }].slice(-100);
      delete t.runtimeApproval;
    }
    if (t.status === "awaiting_approval") {
      t.status = "cancelled"; t.message = "백업 복원 · 이전 승인 요청은 닫았습니다. 다시 준비하세요."; t.updatedAt = now;
    } else if (t.status === "running") {
      const jobs = t.quoteId ? project.jobs.filter(job => job.quoteId === t.quoteId) : [];
      // A submitted service job keeps its remote ID, so polling can still collect the result.
      if (jobs.length && jobs.every(job => job.remoteId)) { t.backendJobIds = jobs.map(job => job.id); continue; }
      const local = t.localOnly || t.taskId.startsWith("LOCAL_") || t.taskId === "X05";
      t.status = local ? "failed" : "submission_unknown";
      t.message = "백업 복원 · 실행 중이던 작업입니다. 저장된 결과만 복구할 수 있으며 자동 재실행하지 않습니다."; t.updatedAt = now;
    }
  }
  for (const d of w.deliveries) if (d.status === "queued") { d.status = "failed"; d.errors = [...(d.errors ?? []), "백업 복원 · 이전 Unity 전달 대기를 닫았습니다. 새 전달을 준비하세요."]; }
  for (const run of w.autoRigRuns ?? []) if (run.state === "running") { run.state = "failed"; run.message = "백업 복원으로 중단됐습니다. 자동으로 리깅하지 않습니다."; run.updatedAt = now; }
  for (const h of w.externalRigHandoffs ?? []) if (["preparing", "inspecting"].includes(h.state)) { h.state = "failed"; h.error = "백업 복원으로 중단됐습니다."; h.updatedAt = now; }
  delete w.target; delete w.connections; delete w.legacyPreview; delete w.storageReport; delete w.autoRigReadiness;
  w.revision++;
  return w;
}

/** Copies the files. Call before the project is saved, so a failed copy never leaves a half-restored project in the list. */
export async function copyGraphicsBackup(store: Store, projectId: string, backup: GraphicsBackup) {
  store.assertProjectAvailable(projectId);
  if (store.get("graphics", projectId)) throw damaged("같은 프로젝트의 3D 작업이 이미 있습니다.");
  for (const relative of backup.files) {
    const source = backupFile(backup.base, relative), target = store.file(projectId, relative);
    if (!source) throw damaged(`복사 중 파일이 사라졌습니다: ${relative}`);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.copyFile(source, target);
  }
}
/** Registers the restored workspace. Call right after the project itself was saved. */
export function registerGraphicsBackup(store: Store, projectId: string, backup: GraphicsBackup): GraphicsWorkspace {
  const w = closeRestoredWork(backup.workspace, store.project(projectId), new Date().toISOString());
  const json = JSON.stringify(w);
  store.put("graphics", projectId, w, json);
  store.write(projectId, MANIFEST, json);
  return w;
}
