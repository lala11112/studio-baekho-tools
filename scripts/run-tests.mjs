// 테스트 전용 임시 폴더를 만들어 TEMP로 넘기고, 끝나면(실패·중단 포함) 통째로 지운다.
//   npm test                          전체
//   npm test -- tests/foo.test.ts     일부만
//   node scripts/run-tests.mjs --test <node 인자...>   node에 그대로 전달
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PREFIX = "bhk-test-";
const STALE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_FLAGS = ["--import", "tsx", "--test", "--test-force-exit", "--test-concurrency=4"];
const DEFAULT_FILES = "tests/*.test.ts";

const args = process.argv.slice(2);
const nodeArgs = args.includes("--test")
  ? args
  : [
      ...DEFAULT_FLAGS,
      ...args.filter((a) => a.startsWith("-")),
      ...(args.some((a) => !a.startsWith("-")) ? args.filter((a) => !a.startsWith("-")) : [DEFAULT_FILES]),
    ];

const base = os.tmpdir();

// 강제 종료(작업 관리자 등)로 남은 이전 실행의 폴더만 치운다.
// 이 스크립트가 만든 이름이고, 하루가 지났고, 만든 프로세스가 없을 때만 지운다.
function sweepStale() {
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    const owner = new RegExp(`^${PREFIX}(\\d+)-[A-Za-z0-9]{6}$`).exec(entry.name);
    if (!owner || !entry.isDirectory()) continue;
    const dir = path.join(base, entry.name);
    try {
      if (Date.now() - fs.statSync(dir).mtimeMs < STALE_MS || isAlive(Number(owner[1]))) continue;
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 사용 중이면 다음 실행에서 다시 시도한다.
    }
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

sweepStale();
const root = fs.mkdtempSync(path.join(base, `${PREFIX}${process.pid}-`));
const child = spawn(process.execPath, nodeArgs, {
  stdio: "inherit",
  env: { ...process.env, TEMP: root, TMP: root, TMPDIR: root },
});

// Ctrl+C는 자식에게도 전달되므로, 자식이 끝난 뒤 정리까지 마치고 종료한다.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));

let finished = false;
function finish(code) {
  if (finished) return;
  finished = true;
  try {
    // Electron이 파일을 늦게 놓는 경우가 있어 잠시 재시도한다.
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (error) {
    console.warn(`테스트 임시 폴더를 지우지 못했습니다(${error.code}): ${root}`);
  }
  process.exit(code);
}

child.on("error", (error) => {
  console.error(error.message);
  finish(1);
});
child.on("exit", (code) => finish(code ?? 1));
