import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import initSqlJs from "sql.js";
import { describeStartupFailure, reportStartupFailure } from "../electron/startup-failure";

const app = path.resolve("program"), data = path.resolve("profile");
const problem = (message: string, extra: object = {}) => Object.assign(new Error(message), extra);
const reason = (error: unknown) => describeStartupFailure(error, data, app).message;

test("a failed start is explained by what the person can do about it", async () => {
  assert.match(reason(problem("ENOSPC: no space left on device, write", { code: "ENOSPC" })), /공간/);
  for (const code of ["EACCES", "EPERM", "EBUSY"]) assert.match(reason(problem(`${code}: denied`, { code, path: path.join(data, "workbench.db") })), /열거나 쓸 수 없습니다/);
  assert.match(reason(new SyntaxError("Unexpected end of JSON input")), /자료 중 하나/);
  assert.match(reason(problem("ERR_FILE_NOT_FOUND (-6) loading 'file:///index.html'", { code: "ERR_FILE_NOT_FOUND" })), /프로그램 파일/);
  assert.match(reason(problem("ENOENT: no such file", { code: "ENOENT", path: path.join(app, "node_modules/x.wasm") })), /프로그램 파일/);
  assert.match(reason(problem("ENOENT: no such file", { code: "ENOENT", path: path.join(data, "projects/a.json") })), /예상하지 못한/);
  assert.match(reason(problem("ERR_CONNECTION_REFUSED (-102)")), /개발용/);
  for (const value of ["문자열", undefined, problem("x")]) assert.match(reason(value), /예상하지 못한/);
  const SQL = await initSqlJs();
  let damaged: unknown;
  try { new SQL.Database(Buffer.from("not a database at all, just text".repeat(40))).run("CREATE TABLE a(b)"); } catch (error) { damaged = error; }
  assert.match(reason(damaged), /workbench\.db/);
});

test("the notice says the data is kept, where it is and what went wrong", () => {
  const failure = describeStartupFailure(problem("EBUSY: locked", { code: "EBUSY", path: path.join(data, "workbench.db") }), data, app);
  assert.match(failure.detail, /지우지 않았습니다/); assert(failure.detail.includes(data)); assert(failure.detail.includes("workbench.db")); assert.match(failure.detail, /EBUSY: locked/);
  assert.match(failure.report, /코드: EBUSY/);
  assert(describeStartupFailure(problem("길다".repeat(2000)), data, app).detail.length < 1000);
});

test("the report is kept and the question returns until it is closed", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "startup-failure-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const answers = [1, 2, 0], asked: boolean[] = []; let opened = 0, copied = "";
  await reportStartupFailure(problem("boom"), root, app, { ask: async (_failure, done) => { asked.push(done); return answers.shift()!; }, openData: () => { opened++; }, copy: report => { copied = report; } });
  assert.deepEqual(asked, [false, false, true]); assert.equal(opened, 1); assert.match(copied, /boom/);
  assert.equal(fs.readFileSync(path.join(root, "startup-error.txt"), "utf8"), copied);
});

test("a problem while telling the person still ends the start", async () => {
  const missing = path.join(os.tmpdir(), "startup-failure-missing", "nowhere");
  await reportStartupFailure(problem("boom"), missing, app, { ask: async () => { throw new Error("no dialog"); }, openData: () => {}, copy: () => {} });
  await reportStartupFailure(problem("boom"), missing, app, { ask: async () => 1, openData: () => { throw new Error("no folder"); }, copy: () => {} });
});
