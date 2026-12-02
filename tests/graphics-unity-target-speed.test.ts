import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readUnityTarget } from "../engine/graphics-unity";

test("the render pipeline asset is found from .asset metadata without reading every file", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "unity-target-speed-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  const guid = "0123456789abcdef0123456789abcdef";
  write("ProjectSettings/ProjectVersion.txt", "m_EditorVersion: 6000.3.10f1\n");
  write("ProjectSettings/GraphicsSettings.asset", `GraphicsSettings:\n  m_CustomRenderPipeline: {fileID: 11400000, guid: ${guid}, type: 2}\n`);
  write("Packages/manifest.json", JSON.stringify({ dependencies: { "com.unity.render-pipelines.universal": "17.0.0" } }));
  write("Assets/Settings/PC_RPAsset.asset", "MonoBehaviour:\n  m_RendererDataList:\n  - {fileID: 1}\n");
  write("Assets/Settings/PC_RPAsset.asset.meta", `fileFormatVersion: 2\nguid: ${guid}\n`);
  // Another kind of asset that wrongly carries the same GUID can never be the pipeline asset.
  write("Assets/Props/Crate.prefab.meta", `fileFormatVersion: 2\nguid: ${guid}\n`);
  // Many unrelated files are only listed; a long .meta is read only at its top.
  for (let index = 0; index < 300; index++) write(`Assets/Many/Item${index}.mat.meta`, `fileFormatVersion: 2\nguid: ${index.toString(16).padStart(32, "0")}\n`);
  write("Assets/Large/Huge.asset.meta", `fileFormatVersion: 2\nguid: ${"f".repeat(32)}\n${"x".repeat(200000)}`);
  const target = readUnityTarget(root);
  assert.equal(target.pipeline, "urp");
});
