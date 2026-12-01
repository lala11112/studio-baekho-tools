import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Store } from "../engine/store";
import { GraphicsEngine } from "../engine/graphics";
import { copyGraphicsBackup, readGraphicsBackup, registerGraphicsBackup } from "../engine/graphics-restore";

const sha = (value: Buffer) => createHash("sha256").update(value).digest("hex");
async function fixture(t: { after(fn: () => void): void }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graphics-restore-"));
  t.after(() => { assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(os.tmpdir())); fs.rmSync(root, { recursive: true, force: true }); });
  const backup = path.join(root, "백업"), store = new Store(path.join(root, "app"));
  await store.open(path.resolve("node_modules/sql.js/dist/sql-wasm.wasm"));
  const put = (relative: string, text: string) => { const file = path.join(backup, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); const bytes = Buffer.from(text); return { path: relative, sha256: sha(bytes), bytes: bytes.length, kind: "model" }; };
  const now = "2026-11-30T00:00:00.000Z", id = "project-one";
  const version = (vid: string, file: any) => ({ id: vid, objectId: "object", role: "model", slot: "main", label: vid, files: [file], createdAt: now, sourceVersionIds: [], provenance: { type: "import" }, warnings: [] });
  const task = (tid: string, status: string, extra = {}) => ({ id: tid, objectId: "object", taskId: "M01", createdAt: now, updatedAt: now, status, inputVersionIds: [], settings: {}, instruction: "", requestHash: "h", outputVersionIds: [], backendJobIds: [], message: "", localOnly: false, ...extra });
  const workspace: any = { schemaVersion: 1, id, projectId: id, revision: 4,
    objects: [{ id: "object", name: "대검", kind: "weapon", createdAt: now, selectedTasks: [], instruction: "", settings: {}, references: [], accepted: { "model:main": "v1" } }],
    versions: [version("v1", put("graphics/imports/v1/model.glb", "one")), version("v2", put("assets/shared.glb", "two"))],
    tasks: [task("done", "review", { paidApproval: { requestHash: "h", provider: "tripo", credits: 30, approvedAt: now } }), task("wait", "awaiting_approval"), task("lost", "running"), task("local", "running", { localOnly: true }), task("sent", "running", { quoteId: "q" })],
    deliveries: [{ id: "d", objectId: "object", versionIds: ["v1"], status: "queued", errors: [], warnings: [], files: [] }],
    target: { id: "t", projectPath: "C:/other-pc" } };
  const save = () => put("graphics/workspace.json", JSON.stringify(workspace)); save();
  put("graphics/jobs/done/report.json", "{}"); put("graphics/jobs/done/tool.exe", "MZ");
  const project: any = { schemaVersion: 1, id, name: "복원", assets: [], parts: [], jobs: [{ id: "j", quoteId: "q", remoteId: "remote", status: "running" }], builds: [], assemblies: [], updatedAt: now };
  const restore = async () => { const b = await readGraphicsBackup(project, backup); assert(b); await copyGraphicsBackup(store, id, b); store.save(project); registerGraphicsBackup(store, id, b); return b; };
  return { root, backup, store, put, workspace, save, project, id, restore };
}

test("a restored backup brings back objects, versions, acceptance and cost records in a closed state", async t => {
  const f = await fixture(t); const b = await f.restore();
  assert.deepEqual(b.problems, []);
  const engine = new GraphicsEngine(f.store, {} as any, { resources: "" } as any), w = engine.get(f.id);
  assert.deepEqual(w.objects, f.workspace.objects);
  assert.deepEqual(w.versions, f.workspace.versions);
  assert.deepEqual(w.tasks.find(x => x.id === "done"), f.workspace.tasks[0]);
  assert.deepEqual(w.tasks.map(x => x.status), ["review", "cancelled", "submission_unknown", "failed", "running"]);
  assert.deepEqual(w.tasks.at(-1)!.backendJobIds, ["j"], "a submitted service job stays collectable by its remote ID");
  assert.equal(w.deliveries[0].status, "failed"); assert.equal(w.target, undefined);
  for (const v of w.versions) for (const file of v.files) assert.equal(sha(fs.readFileSync(f.store.file(f.id, file.path))), file.sha256);
  assert(fs.existsSync(f.store.file(f.id, "graphics/jobs/done/report.json")));
  assert(!fs.existsSync(f.store.file(f.id, "graphics/jobs/done/tool.exe")), "executables are never copied");
  const reopened = new Store(f.store.root); await reopened.open(path.resolve("node_modules/sql.js/dist/sql-wasm.wasm"));
  assert.equal((reopened.get<any>("graphics", f.id)).versions.length, 2);
});
test("a missing or changed file is reported and marked, without losing the rest of the work", async t => {
  const f = await fixture(t);
  fs.writeFileSync(path.join(f.backup, "graphics/imports/v1/model.glb"), "ONE"); fs.rmSync(path.join(f.backup, "assets/shared.glb"));
  const b = await f.restore();
  assert.deepEqual(b.problems.sort(), ["assets/shared.glb", "graphics/imports/v1/model.glb"]);
  const w = f.store.get<any>("graphics", f.id);
  assert.equal(w.objects.length, 1); assert(w.versions.every((v: any) => /확인하지 못했습니다/.test(v.warnings[0])));
  assert(!fs.existsSync(f.store.file(f.id, "graphics/imports/v1/model.glb")), "changed bytes are not presented as the original");
});
test("a foreign, escaping or malformed workspace is refused before anything is written", async t => {
  const f = await fixture(t), original = JSON.stringify(f.workspace);
  for (const change of [(w: any) => { w.projectId = "other"; }, (w: any) => { w.versions[0].files[0].path = "../outside.glb"; }, (w: any) => { w.versions[0].files[0].path = "graphics/jobs/done/tool.exe"; },
    (w: any) => { w.versions[1].id = "v1"; }, (w: any) => { w.versions[0].objectId = "none"; }, (w: any) => { delete w.tasks; }]) {
    const w = JSON.parse(original); change(w); f.put("graphics/workspace.json", JSON.stringify(w));
    await assert.rejects(readGraphicsBackup(f.project, f.backup), /복원할 수 없습니다/);
  }
  assert(!fs.existsSync(f.store.directory(f.id))); assert.equal(f.store.get("graphics", f.id), undefined);
});
test("older backups without a graphics workspace still open, and a project deleted this session can be restored", async t => {
  const f = await fixture(t);
  await f.restore();
  await f.store.deleteProject(f.id, async directory => fs.rmSync(directory, { recursive: true, force: true }));
  await assert.rejects(f.restore(), /이미 삭제된/);
  f.store.allowRestoredProject(f.id);
  await f.restore(); assert.equal(f.store.get<any>("graphics", f.id).objects.length, 1);
  await assert.rejects(f.restore(), /이미 있습니다/);
  fs.rmSync(path.join(f.backup, "graphics"), { recursive: true });
  assert.equal(await readGraphicsBackup(f.project, f.backup), undefined);
});
