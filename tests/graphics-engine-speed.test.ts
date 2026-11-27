import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../engine/store";
import { Engine } from "../engine/engine";
import { GraphicsEngine } from "../engine/graphics";
import type { GraphicsWorkspace } from "../shared/graphics";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");
const wasm = path.resolve("node_modules/sql.js/dist/sql-wasm.wasm");

async function fixture(t: any, options: Record<string, unknown> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graphics-speed-"));
  const store = new Store(root); await store.open(wasm);
  const forbidden = async () => { throw Error("No external service in speed tests"); };
  const engine = new Engine(store, { balance: forbidden, upload: forbidden, submit: forbidden } as any);
  const project = engine.create("Speed");
  const graphics = new GraphicsEngine(store, engine, { resources: path.resolve("integrations"), ...options } as any);
  t.after(() => { graphics.shutdown(); store.db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const created = await graphics.action(project.id, { kind: "create-object", name: "Thing", objectKind: "prop" });
  const objectId = created.objects[0].id;
  let n = 0;
  const importAs = (role: "design" | "model", ext: string) => {
    const file = path.join(root, `src-${++n}.${ext}`); fs.writeFileSync(file, ext === "png" ? png : Buffer.from(`fake-${n}-${ext}`));
    return graphics.importFiles(project.id, objectId, role, [file]).versions.at(-1)!;
  };
  return { root, store, engine, graphics, project, objectId, importAs };
}
const onDisk = async (root: string) => { const other = new Store(root); await other.open(wasm); try { return other; } finally { /* caller closes */ } };

test("progress-only saves are visible at once but reach disk only on flush; state changes flush immediately", async t => {
  const f = await fixture(t);
  f.store.deferDelayMs = 60_000;
  const w = f.graphics.get(f.project.id);
  w.objects[0].instruction = "progress";
  const before = f.store.revision;
  (f.graphics as any).save(w, false);
  assert.equal(f.graphics.get(f.project.id).objects[0].instruction, "progress", "Readers see deferred progress");
  assert.ok(f.store.revision > before, "Revision changes so the UI refreshes");
  let disk = await onDisk(f.root);
  assert.notEqual(disk.get<GraphicsWorkspace>("graphics", f.project.id)?.objects[0].instruction, "progress", "Not yet written");
  disk.db.close();
  const json = f.store.file(f.project.id, "graphics/workspace.json");
  assert.notEqual(JSON.parse(fs.readFileSync(json, "utf8")).objects[0].instruction, "progress");

  // A durable transition writes everything, including the earlier progress.
  await f.graphics.action(f.project.id, { kind: "update-object", objectId: f.objectId, patch: { name: "Renamed" } });
  disk = await onDisk(f.root);
  const saved = disk.get<GraphicsWorkspace>("graphics", f.project.id)!;
  disk.db.close();
  assert.equal(saved.objects[0].name, "Renamed");
  assert.equal(saved.objects[0].instruction, "progress");
  const text = fs.readFileSync(json, "utf8");
  assert.ok(!text.includes("\n"), "workspace.json is written without indentation");
  assert.equal(JSON.parse(text).objects[0].name, "Renamed");
});

test("flushPending writes coalesced progress (shutdown path) and the timer coalesces bursts", async t => {
  const f = await fixture(t);
  f.store.deferDelayMs = 30;
  for (let i = 0; i < 20; i++) { const w = f.graphics.get(f.project.id); w.objects[0].instruction = `step ${i}`; (f.graphics as any).save(w, false); }
  await new Promise(resolve => setTimeout(resolve, 120));
  const disk = await onDisk(f.root);
  assert.equal(disk.get<GraphicsWorkspace>("graphics", f.project.id)?.objects[0].instruction, "step 19");
  disk.db.close();
  assert.equal(JSON.parse(fs.readFileSync(f.store.file(f.project.id, "graphics/workspace.json"), "utf8")).objects[0].instruction, "step 19");
});

test("hash checks reuse an unchanged file, re-read when forced, and catch same-size edits", async t => {
  const f = await fixture(t);
  const model = f.importAs("model", "fbx");
  const file = model.files[0];
  const reads = t.mock.method(fs, "readSync");
  (f.graphics as any).verified(f.project.id, file);
  (f.graphics as any).verified(f.project.id, file);
  assert.equal(reads.mock.callCount(), 0, "Unchanged file: cached digest, no re-read");
  (f.graphics as any).verified(f.project.id, file, true);
  assert.ok(reads.mock.callCount() > 0, "Paid-upload path always re-reads in full");
  reads.mock.restore();
  const absolute = f.store.file(f.project.id, file.path);
  const bytes = fs.readFileSync(absolute); bytes[0] ^= 0xff;
  await new Promise(resolve => setTimeout(resolve, 20));
  fs.writeFileSync(absolute, bytes);
  assert.throws(() => (f.graphics as any).verified(f.project.id, file), /원본 해시가 달라졌습니다/);
});

test("automatic planar inspection runs in the background, never blocks approval, and yields to user work", async t => {
  const started: string[] = [];
  const f = await fixture(t, { planar: (args: any) => { started.push(args.sourceVersionId); return new Promise((_, reject) => args.signal.addEventListener("abort", () => reject(Error("aborted")))); },
    native: async () => { throw Error("native stub"); } });
  const model = f.importAs("model", "fbx");
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.deepEqual(started, [model.id], "New model gets one automatic inspection");
  assert.equal(f.graphics.isActive(f.project.id), false, "Background inspection is not user activity");
  assert.equal(f.graphics.hasBackground(f.project.id), true);
  const w = f.graphics.get(f.project.id); w.objects[0].accepted["model:main"] = model.id; (f.graphics as any).save(w);
  await f.graphics.action(f.project.id, { kind: "prepare", objectId: f.objectId, taskId: "X04" });
  const task = f.graphics.get(f.project.id).tasks.find(x => x.taskId === "X04")!;
  await f.graphics.action(f.project.id, { kind: "approve", taskId: task.id });
  assert.equal(f.graphics.hasBackground(f.project.id), false, "Approval stops the background inspection at once");
  await new Promise(resolve => setTimeout(resolve, 50));
  const inspect = f.graphics.get(f.project.id).tasks.find(x => x.taskId === "LOCAL_PLANAR_INSPECT")!;
  assert.equal(inspect.status, "cancelled", inspect.message);
  assert.match(inspect.message, /자동 경계 검사를 멈췄어요/);
  assert.equal(f.graphics.hasBackground(f.project.id), false);
});

test("style guide: validation, clearing, and frozen tasks ignore later edits", async t => {
  const f = await fixture(t);
  const a = f.importAs("design", "png"), b = f.importAs("design", "png"), modelVersion = f.importAs("model", "fbx");
  const set = (styleGuide: any) => f.graphics.action(f.project.id, { kind: "set-style-guide", styleGuide });
  await assert.rejects(set({ genre: "space-opera" }), /장르 값을 목록에서/);
  await assert.rejects(set({ notes: "x".repeat(2001) }), /2,000자/);
  await assert.rejects(set({ referenceVersionIds: [a.id, a.id] }), /서로 다른 이미지 4장/);
  await assert.rejects(set({ referenceVersionIds: [a.id, b.id, "c", "d", "e"] }), /4장/);
  await assert.rejects(set({ referenceVersionIds: [modelVersion.id] }), /이미지 결과만/);
  const saved = await set({ genre: "fantasy", style: "stylized", palette: "muted", notes: "두꺼운 외곽선", referenceVersionIds: [a.id], extra: "ignored" });
  assert.deepEqual({ ...saved.styleGuide, updatedAt: undefined }, { genre: "fantasy", style: "stylized", palette: "muted", notes: "두꺼운 외곽선", referenceVersionIds: [a.id], updatedAt: undefined });
  assert.ok(saved.styleGuide!.updatedAt);
  const objectsBefore = JSON.stringify(saved.objects), versionsBefore = JSON.stringify(saved.versions);

  await f.graphics.action(f.project.id, { kind: "update-object", objectId: f.objectId, patch: { instruction: "a lantern" } });
  await f.graphics.action(f.project.id, { kind: "prepare", objectId: f.objectId, taskId: "I01" });
  const task = f.graphics.get(f.project.id).tasks.find(x => x.taskId === "I01")!;
  assert.deepEqual(task.inputVersionIds, [a.id], "Style image is a frozen input");
  assert.deepEqual(task.objectSnapshot!.references, [{ versionId: a.id, role: "style" }]);
  assert.deepEqual(f.graphics.get(f.project.id).objects[0].references, [], "The object itself is not edited");
  const frozen = JSON.stringify(task);

  await set({ genre: "scifi", referenceVersionIds: [b.id] });
  assert.equal(JSON.stringify(f.graphics.get(f.project.id).tasks.find(x => x.id === task.id)), frozen, "Prepared task keeps its snapshot and hash");
  const cleared = await set(null);
  assert.equal(cleared.styleGuide, undefined);
  assert.equal(JSON.stringify(cleared.versions), versionsBefore);
  assert.equal(JSON.stringify(cleared.objects.map(o => ({ ...o, instruction: "" }))), JSON.stringify(JSON.parse(objectsBefore).map((o: any) => ({ ...o, instruction: "" }))));
});

test("state revision changes on every record write", async t => {
  const f = await fixture(t);
  const before = f.store.revision;
  f.store.put("settings", "local", { ...f.store.settings });
  assert.equal(f.store.revision, before + 1);
});
