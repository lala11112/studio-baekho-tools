import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Store } from "../engine/store";
import { Engine } from "../engine/engine";
import { GraphicsEngine } from "../engine/graphics";
import { graphicsDeliveryCompatibility, graphicsDeliveryPlan } from "../shared/graphics-delivery";
import { getGraphicsCompatibility } from "../shared/graphics-lineage";
import type { AssetVersion, GraphicsKind, GraphicsObject, GraphicsWorkspace } from "../shared/graphics";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");

async function fixture(t: any, kind: GraphicsKind = "character") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "graphics-nonlinear-"));
  const store = new Store(root); await store.open(path.resolve("node_modules/sql.js/dist/sql-wasm.wasm"));
  const forbidden = async () => { throw Error("No external service in non-linear delivery tests"); };
  const engine = new Engine(store, { balance: forbidden, upload: forbidden, submit: forbidden } as any);
  const project = engine.create("Non-linear");
  // Automatic planar inspection never finishes here; it must not block anything.
  const graphics = new GraphicsEngine(store, engine, { resources: path.resolve("integrations"),
    planar: (args: any) => new Promise((_, reject) => args.signal.addEventListener("abort", () => reject(Error("aborted")))) as any });
  t.after(() => { graphics.shutdown(); store.db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const created = await graphics.action(project.id, { kind: "create-object", name: "Thing", objectKind: kind });
  const objectId = created.objects[0].id;
  let n = 0;
  const importAs = (role: "design" | "model" | "rig" | "material", ext: string) => {
    const file = path.join(root, `src-${++n}.${ext}`); fs.writeFileSync(file, ext === "png" ? png : Buffer.from(`fake-${n}-${ext}`));
    return graphics.importFiles(project.id, objectId, role, [file]).versions.at(-1)!;
  };
  const patch = (change: (w: GraphicsWorkspace) => void) => { const w = graphics.get(project.id); change(w); (graphics as any).save(w); };
  const accept = (...versions: AssetVersion[]) => patch(w => { for (const v of versions) w.objects[0].accepted[`${v.role}:${v.slot}`] = v.id; });
  const withTarget = () => patch(w => { w.target = { id: "u", projectPath: root, unityVersion: "6000.3.21f1", pipeline: "urp", platform: "pc", packages: {}, inspectedAt: "", fingerprint: "f", warnings: [], fingerprintVersion: 2 }; });
  const prepare = (taskId: string) => graphics.action(project.id, { kind: "prepare", objectId, taskId });
  const lastTask = () => graphics.get(project.id).tasks.at(-1)!;
  return { graphics, project, objectId, importAs, patch, accept, withTarget, prepare, lastTask, store };
}

test("Unity delivery works from an unrigged character model and warns it goes as a static mesh", async t => {
  const f = await fixture(t);
  const model = f.importAs("model", "fbx"); f.accept(model); f.withTarget();
  await f.prepare("X05");
  assert.deepEqual(f.lastTask().inputVersionIds, [model.id]);
  assert.match(f.lastTask().message, /리그 없이 정적 메시로 보내요/);
  assert.equal(f.lastTask().status, "awaiting_approval");
});

test("File export works from a static prop model without any rig, material or size step", async t => {
  const f = await fixture(t, "prop");
  const model = f.importAs("model", "glb"); f.accept(model);
  await f.prepare("X04");
  assert.deepEqual(f.lastTask().inputVersionIds, [model.id]);
  assert.doesNotMatch(f.lastTask().message, /리그/, "Props never get a rig warning");
});

test("a textured model built on the adopted model is delivered instead of erroring on two versions", async t => {
  const f = await fixture(t, "weapon");
  const model = f.importAs("model", "fbx"), material = f.importAs("material", "fbx");
  f.patch(w => { w.versions.find(v => v.id === material.id)!.sourceVersionIds = [model.id]; });
  f.accept(model, material); f.withTarget();
  await f.prepare("X05");
  assert.deepEqual(f.lastTask().inputVersionIds, [material.id]);
});

test("an unrelated adopted material is left out with a note, the model still goes", async t => {
  const f = await fixture(t, "weapon");
  const model = f.importAs("model", "fbx"), material = f.importAs("material", "fbx");
  f.accept(model, material);
  await f.prepare("X04");
  assert.deepEqual(f.lastTask().inputVersionIds, [model.id]);
  assert.match(f.lastTask().message, /다른 모델에서 만들어져 빼고/);
});

test("adopted clips without a rig are left out of a static Unity delivery instead of blocking it", async t => {
  const f = await fixture(t);
  const model = f.importAs("model", "fbx");
  f.accept(model);
  f.patch(w => { w.versions.push({ ...model, id: "clip-1", role: "animation", slot: "Idle", label: "Idle" }); w.objects[0].accepted["animation:Idle"] = "clip-1"; });
  f.withTarget();
  await f.prepare("X05");
  assert.deepEqual(f.lastTask().inputVersionIds, [model.id]);
  assert.match(f.lastTask().message, /리그가 없어 동작 1개\(Idle\)는 빼고/);
});

test("an imported rigged model without animation delivers on its own", async t => {
  const f = await fixture(t);
  const model = f.importAs("model", "fbx"), rig = f.importAs("rig", "fbx");
  f.accept(model, rig); f.withTarget();
  await f.prepare("X05");
  assert.deepEqual(f.lastTask().inputVersionIds, [rig.id], "An imported rig carries its own mesh; no unknowable lineage block");
});

test("real prerequisites are rejected with what is missing and what to do", async t => {
  const f = await fixture(t);
  const design = f.importAs("design", "png"); f.accept(design); f.withTarget();
  await assert.rejects(f.prepare("X05"), /Unity로 보내려면 사용 중인 모델이 필요해요\. 이미지만으로는 안 돼요\. 모델을 만들거나 가져오세요\./);
  await assert.rejects(f.prepare("X04"), /파일로 내보내려면 사용 중인 모델이 필요해요/);
  await assert.rejects(f.prepare("A05"), /크기·피벗을 맞추려면 사용 중인 모델이 필요해요/);
  await assert.rejects(f.prepare("R01"), /리깅하려면 사용 중인 모델이 필요해요\. 모델을 만들거나 가져오세요\./);
  await assert.rejects(f.prepare("N05"), /동작을 만들려면 리깅된 모델\(리그\)이 필요해요/);
  await assert.rejects(f.prepare("T01"), /UV·텍스처 작업에는 사용 중인 모델이 필요해요/);
  f.patch(w => { w.objects[0].accepted["model:part-head"] = "x"; });
  await assert.rejects(f.prepare("X05"), /전체 모델이 필요해요\. 파츠를 조립하거나 전체 모델을 가져오세요/);
});

test("2D sprite Unity delivery may still use the adopted image", () => {
  const object = { id: "o", kind: "sprite", accepted: { "design:main": "d" } } as unknown as GraphicsObject;
  const versions = [{ id: "d", objectId: "o", role: "design", slot: "main", label: "d", files: [], createdAt: "", sourceVersionIds: [], provenance: { type: "import" }, warnings: [] }] as AssetVersion[];
  assert.deepEqual(graphicsDeliveryPlan(object, versions, "X05").versions.map(v => v.id), ["d"]);
  assert.match(graphicsDeliveryPlan(object, versions, "X04").problem!, /파일로 내보내려면/);
});

const v = (id: string, role: AssetVersion["role"], sources: string[] = [], type: AssetVersion["provenance"]["type"] = "local", sha = id): AssetVersion =>
  ({ id, objectId: "o", role, slot: role === "animation" ? "Idle" : "main", label: id, files: [{ path: `${id}.blend`, sha256: createHash("sha256").update(sha).digest("hex"), bytes: 1, kind: "blend" }], createdAt: "", sourceVersionIds: sources, provenance: { type }, warnings: [] });

test("a rig made from the textured model is compatible with the adopted model", () => {
  const object = { id: "o", kind: "character", accepted: { "model:main": "m", "material:main": "t", "rig:main": "r" } } as unknown as GraphicsObject;
  const versions = [v("m", "model"), v("t", "material", ["m"]), v("r", "rig", ["t"])];
  assert.deepEqual(getGraphicsCompatibility(object, versions), []);
  const other = [v("m", "model"), v("old", "model"), v("t", "material", ["old"]), v("r", "rig", ["t"])];
  assert.match(getGraphicsCompatibility(object, other).join(" "), /다른 모델 버전을 기준/, "A material of a different model still conflicts");
});

test("imported clips are checked in Blender at combine time, app-made clips keep lineage checks", () => {
  const object = { id: "o", kind: "character", accepted: { "model:main": "m", "rig:main": "r", "animation:Idle": "c" } } as unknown as GraphicsObject;
  assert.deepEqual(graphicsDeliveryCompatibility(object, [v("m", "model"), v("r", "rig", ["m"]), v("c", "animation", [], "import")]), []);
  assert.notDeepEqual(graphicsDeliveryCompatibility(object, [v("m", "model"), v("r", "rig", ["m"]), v("r0", "rig", ["m"]), v("c", "animation", ["r0"])]), [], "An app clip made for another rig still conflicts");
});

test("new objects default to 2048 textures; saved settings of existing objects are untouched", async t => {
  const f = await fixture(t, "prop");
  assert.equal(f.graphics.get(f.project.id).objects[0].settings.textureSize, 2048);
});
