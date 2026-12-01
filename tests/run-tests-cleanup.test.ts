import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const runner = path.resolve("scripts/run-tests.mjs");

function run(t: { after(fn: () => void): void }, body: string) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "run-tests-cleanup-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const temp = path.join(base, "temp");
  fs.mkdirSync(temp);
  fs.writeFileSync(
    path.join(base, "sample.test.cjs"),
    `const test=require('node:test'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('sample',()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'leftover-'));fs.writeFileSync(path.join(d,'a.txt'),'x');fs.writeFileSync(${JSON.stringify(path.join(base, "seen.txt"))},d);${body}});`,
  );
  const env: NodeJS.ProcessEnv = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp };
  delete env.NODE_TEST_CONTEXT;
  return { base, temp, go: () => spawnSync(process.execPath, [runner, "--test", path.join(base, "sample.test.cjs")], { env, encoding: "utf8" }) };
}

for (const [name, body, code] of [["passing", "", 0], ["failing", "throw new Error('expected failure');", 1]] as const) {
  test(`a ${name} run leaves nothing in TEMP and keeps its exit code`, (t) => {
    const { base, temp, go } = run(t, body);
    const result = go();
    assert.equal(result.status, code, result.stdout + result.stderr);
    const seen = fs.readFileSync(path.join(base, "seen.txt"), "utf8");
    assert.match(path.relative(temp, seen), /^bhk-test-\d+-/);
    assert.deepEqual(fs.readdirSync(temp), []);
  });
}

test("stale cleanup removes only old folders of this runner whose process is gone", (t) => {
  const { temp, go } = run(t, "");
  const dead = 2 ** 31 - 1;
  const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
  const make = (name: string, aged: boolean) => {
    fs.mkdirSync(path.join(temp, name));
    if (aged) fs.utimesSync(path.join(temp, name), old, old);
  };
  make(`bhk-test-${dead}-AAAAAA`, true);
  make(`bhk-test-${dead}-BBBBBB`, false);
  make(`bhk-test-${process.pid}-CCCCCC`, true);
  make("someone-else-DDDDDD", true);
  assert.equal(go().status, 0);
  assert.deepEqual(fs.readdirSync(temp).sort(), [`bhk-test-${dead}-BBBBBB`, `bhk-test-${process.pid}-CCCCCC`, "someone-else-DDDDDD"].sort());
});
