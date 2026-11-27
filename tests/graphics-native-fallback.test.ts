import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generatedImagesEvidence } from "../engine/graphics-native";

test("generated_images fallback accepts only files in this exact thread's folder", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const thread = "01a21b8e-35a3-73f3-ae34-72a2275a7cd5";
  const folder = path.join(home, "generated_images", thread);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "exec-a.png"), Buffer.from("png-bytes"));
  fs.writeFileSync(path.join(folder, "notes.txt"), "ignored");
  fs.mkdirSync(path.join(home, "generated_images", "other-thread"), { recursive: true });
  const evidence = generatedImagesEvidence(thread, home)!;
  assert.equal(evidence.completed, 1);
  assert.ok(evidence.paths.has(path.resolve(folder, "exec-a.png")));
  assert.equal(evidence.proof.source, "codex-generated-images-folder");
  assert.equal(generatedImagesEvidence("not-a-thread-id", home), undefined, "Only real thread ids");
  assert.equal(generatedImagesEvidence("11111111-2222-3333-4444-555555555555", home), undefined, "Missing folder gives no evidence");
  fs.rmSync(home, { recursive: true, force: true });
});
