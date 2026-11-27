import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../engine/store";
import { Engine } from "../engine/engine";
import { GraphicsEngine } from "../engine/graphics";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");

async function fixture(t: any) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graphics-candidate-actions-"));
  const store = new Store(root); await store.open(path.resolve("node_modules/sql.js/dist/sql-wasm.wasm"));
  const forbidden = async () => { throw Error("No external service in candidate action tests"); };
  const engine = new Engine(store, { balance: forbidden, upload: forbidden, submit: forbidden } as any);
  const project = engine.create("Candidate actions");
  const graphics = new GraphicsEngine(store, engine, { resources: path.resolve("integrations") });
  t.after(() => { graphics.shutdown(); store.db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const created = await graphics.action(project.id, { kind: "create-object", name: "Hero", objectKind: "character" });
  const objectId = created.objects[0].id;
  const image = (name: string) => { const file = path.join(root, name); fs.writeFileSync(file, png); return graphics.importFiles(project.id, objectId, "design", [file]).versions.at(-1)!; };
  const a = image("a.png"), b = image("b.png");
  const object = () => graphics.get(project.id).objects.find(o => o.id === objectId)!;
  return { graphics, project, objectId, a, b, object };
}

test("unaccept clears only the exact in-use version and keeps every file and version", async t => {
  const { graphics, project, objectId, a, b, object } = await fixture(t);
  await graphics.action(project.id, { kind: "accept", objectId, versionId: b.id });
  assert.equal(object().accepted["design:main"], b.id);
  const before = graphics.get(project.id);

  await assert.rejects(graphics.action(project.id, { kind: "unaccept", objectId, versionId: a.id }), /사용 중인 결과가 아닙니다/);
  assert.equal(object().accepted["design:main"], b.id, "A stale unaccept for another version never clears the slot");
  await assert.rejects(graphics.action(project.id, { kind: "unaccept", objectId, versionId: "missing" }), /이 대상의 결과가 아닙니다/);

  const after = await graphics.action(project.id, { kind: "unaccept", objectId, versionId: b.id });
  assert.deepEqual(object().accepted, {});
  assert.deepEqual(after.versions.map(v => v.id), before.versions.map(v => v.id), "Versions are never deleted");
  assert.ok(after.revision > before.revision);

  // Undo of 사용 취소 is a plain accept of the same version.
  await graphics.action(project.id, { kind: "accept", objectId, versionId: b.id });
  assert.equal(object().accepted["design:main"], b.id);
});

test("unaccept leaves other slots alone", async t => {
  const { graphics, project, objectId, a, b, object } = await fixture(t);
  await graphics.action(project.id, { kind: "accept", objectId, versionId: a.id });
  // A different, unrelated slot the user already uses.
  const w = graphics.get(project.id); w.objects[0].accepted["model:main"] = "kept-model";
  (graphics as any).save(w);
  await graphics.action(project.id, { kind: "unaccept", objectId, versionId: a.id });
  assert.deepEqual(object().accepted, { "model:main": "kept-model" });
  void b;
});

test("unaccept of an assembly also releases the parts accepted with it", async t => {
  const { graphics, project, objectId, object } = await fixture(t);
  const w = graphics.get(project.id);
  const model = (id: string, slot: string) => ({ id, objectId, role: "model" as const, slot, label: id, files: [], createdAt: "", sourceVersionIds: [], provenance: { type: "local" as const, jobId: "assembly" }, warnings: [] });
  w.versions.push(model("whole", "main"), model("head", "part-head"));
  w.tasks.push({ id: "assembly", objectId, taskId: "M08", createdAt: "", updatedAt: "", status: "review", inputVersionIds: [], settings: {}, instruction: "", requestHash: "h", outputVersionIds: ["whole", "head"], backendJobIds: [], message: "", localOnly: true });
  w.objects[0].accepted = { "model:main": "whole", "model:part-head": "head", "model:part-body": "other-body" };
  (graphics as any).save(w);
  await graphics.action(project.id, { kind: "unaccept", objectId, versionId: "whole" });
  assert.deepEqual(object().accepted, { "model:part-body": "other-body" });
});

test("set-version-hidden sets candidates aside, restores them and refuses the in-use one", async t => {
  const { graphics, project, objectId, a, b, object } = await fixture(t);
  assert.equal(object().hiddenVersionIds, undefined, "Older workspaces have no field; it stays optional");
  await graphics.action(project.id, { kind: "set-version-hidden", objectId, versionIds: [a.id], hidden: true });
  assert.deepEqual(object().hiddenVersionIds, [a.id]);
  assert.ok(graphics.get(project.id).versions.some(v => v.id === a.id), "Hiding never deletes the version");
  await graphics.action(project.id, { kind: "set-version-hidden", objectId, versionIds: [a.id], hidden: true });
  assert.deepEqual(object().hiddenVersionIds, [a.id], "Hiding twice is idempotent");

  await graphics.action(project.id, { kind: "accept", objectId, versionId: b.id });
  await assert.rejects(graphics.action(project.id, { kind: "set-version-hidden", objectId, versionIds: [b.id], hidden: true }), /사용 중인 후보는 뺄 수 없습니다/);
  await assert.rejects(graphics.action(project.id, { kind: "set-version-hidden", objectId, versionIds: ["other"], hidden: true }), /후보를 선택하세요/);
  await assert.rejects(graphics.action(project.id, { kind: "set-version-hidden", objectId, versionIds: [], hidden: false }), /후보를 선택하세요/);

  await graphics.action(project.id, { kind: "set-version-hidden", objectId, versionIds: [a.id], hidden: false });
  assert.equal(object().hiddenVersionIds, undefined, "Restoring the last hidden candidate removes the optional field");
  assert.equal(object().accepted["design:main"], b.id, "Hiding/restoring never changes acceptance");
});

test("set-object-trashed moves an object to 휴지통 and back without deleting anything", async t => {
  const { graphics, project, objectId, a, b, object } = await fixture(t);
  await graphics.action(project.id, { kind: "accept", objectId, versionId: b.id });
  const before = graphics.get(project.id);
  assert.equal(object().trashedAt, undefined, "Older workspaces have no field; it stays optional");

  await graphics.action(project.id, { kind: "set-object-trashed", objectId, trashed: true });
  assert.ok(object().trashedAt, "The object is marked as trashed");
  const after = graphics.get(project.id);
  assert.deepEqual(after.versions.map(v => v.id), before.versions.map(v => v.id), "Trashing never deletes versions");
  assert.equal(object().accepted["design:main"], b.id, "Acceptance stays");

  await graphics.action(project.id, { kind: "set-object-trashed", objectId, trashed: false });
  assert.equal(object().trashedAt, undefined, "Restoring removes the optional field");
  await assert.rejects(graphics.action(project.id, { kind: "set-object-trashed", objectId: "missing", trashed: true }));
  void a;
});

test("set-object-trashed refuses an object with running or approval-waiting work", async t => {
  const { graphics, project, objectId, object } = await fixture(t);
  const w = graphics.get(project.id);
  w.tasks.push({ id: "busy", objectId, taskId: "M08", createdAt: "", updatedAt: "", status: "awaiting_approval", inputVersionIds: [], settings: {}, instruction: "", requestHash: "h", outputVersionIds: [], backendJobIds: [], message: "", localOnly: true });
  (graphics as any).save(w);
  await assert.rejects(graphics.action(project.id, { kind: "set-object-trashed", objectId, trashed: true }), /진행 중이거나 승인을 기다리는 작업/);
  assert.equal(object().trashedAt, undefined);
});

test("empty-object-trash permanently removes only trashed objects, their versions and app-owned files", async t => {
  const { graphics, project, objectId, a, b, object } = await fixture(t);
  const other = (await graphics.action(project.id, { kind: "create-object", name: "Other", objectKind: "prop" })).objects.at(-1)!.id;
  await assert.rejects(graphics.action(project.id, { kind: "empty-object-trash", objectIds: [objectId] }), /휴지통에 있는 오브젝트만/);
  await graphics.action(project.id, { kind: "set-object-trashed", objectId, trashed: true });
  const files = [a, b].flatMap(v => v.files.map(f => (graphics as any).store.file(project.id, f.path) as string));
  assert(files.every(file => fs.existsSync(file)));
  const after = await graphics.action(project.id, { kind: "empty-object-trash", objectIds: [objectId] });
  assert(!after.objects.some(o => o.id === objectId));
  assert(after.objects.some(o => o.id === other), "Live objects stay");
  assert(!after.versions.some(v => v.objectId === objectId));
  assert(files.every(file => !fs.existsSync(file)), "App-owned copies are deleted");
  void object;
});

test("empty-object-trash refuses while another object still uses a trashed version", async t => {
  const { graphics, project, objectId, a } = await fixture(t);
  const other = (await graphics.action(project.id, { kind: "create-object", name: "Other", objectKind: "prop" })).objects.at(-1)!.id;
  await graphics.action(project.id, { kind: "update-object", objectId: other, patch: { references: [{ versionId: a.id, role: "style" }] } });
  await graphics.action(project.id, { kind: "set-object-trashed", objectId, trashed: true });
  await assert.rejects(graphics.action(project.id, { kind: "empty-object-trash", objectIds: [objectId] }), /다른 오브젝트나 작업이/);
  assert(graphics.get(project.id).objects.some(o => o.id === objectId), "Nothing is removed on refusal");
});
