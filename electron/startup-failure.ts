import fs from "node:fs";
import path from "node:path";

export interface StartupFailure { message: string; detail: string; report: string }

/** What the person can do about a failed start, in plain words. The technical text is kept for the report. */
export function describeStartupFailure(error: unknown, dataRoot: string, appRoot: string): StartupFailure {
  const raw = error instanceof Error ? error : new Error(String(error));
  const code = String((raw as NodeJS.ErrnoException).code ?? "");
  const file = String((raw as NodeJS.ErrnoException).path ?? "");
  const text = `${code} ${raw.message}`;
  const inData = !!file && (path.resolve(file) + path.sep).toLowerCase().startsWith((path.resolve(dataRoot) + path.sep).toLowerCase());
  const keep = "자료 폴더를 통째로 복사해 둔 뒤 도움을 요청하세요. 파일을 지우지 마세요.";
  let reason: string, action: string;
  if (/ENOSPC/.test(text)) [reason, action] = ["디스크에 남은 공간이 없습니다.", "공간을 비운 뒤 다시 여세요."];
  else if (/EACCES|EPERM|EBUSY|EROFS/.test(text)) [reason, action] = ["파일을 열거나 쓸 수 없습니다.", "다른 프로그램(백신·동기화)이 쓰고 있는지 확인하고 다시 여세요."];
  else if (/not a database|malformed|disk image/i.test(text)) [reason, action] = ["저장된 작업 목록(workbench.db)이 손상됐습니다.", keep];
  else if (raw instanceof SyntaxError || /not valid JSON|Unexpected (end|token)/i.test(text)) [reason, action] = ["저장된 자료 중 하나를 읽을 수 없습니다.", keep];
  else if (/ERR_CONNECTION_REFUSED/.test(text)) [reason, action] = ["개발용 화면 서버에 연결하지 못했습니다.", "개발 서버를 먼저 켜거나 일반 방법으로 여세요."];
  else if (!inData && /ERR_FILE_NOT_FOUND|ENOENT|MODULE_NOT_FOUND|wasm/i.test(text)) [reason, action] = ["프로그램 파일이 일부 없습니다.", "다시 빌드하거나 다시 설치하세요. 저장한 작업은 그대로입니다."];
  else [reason, action] = ["시작하는 중 예상하지 못한 문제가 생겼습니다.", "한 번 더 열어 보고, 계속되면 오류 내용을 복사해 도움을 요청하세요."];
  return {
    message: reason,
    detail: `${action}\n\n저장한 자료는 지우지 않았습니다.\n${file ? `파일: ${file}\n` : ""}자료 폴더: ${dataRoot}\n오류: ${raw.message.slice(0, 300)}`,
    report: `${new Date().toISOString()}\n프로그램: ${appRoot}\n자료: ${dataRoot}\n${code ? `코드: ${code}\n` : ""}${raw.stack ?? raw.message}\n`,
  };
}

export interface StartupFailurePrompt {
  /** Resolves to the chosen button: 0 close, 1 open the data folder, 2 copy the report. */
  ask: (failure: StartupFailure, copied: boolean) => Promise<number>;
  openData: () => unknown;
  copy: (report: string) => void;
}

/** Keeps a copy of the report next to the data and asks until the person closes. Never throws. */
export async function reportStartupFailure(error: unknown, dataRoot: string, appRoot: string, prompt: StartupFailurePrompt): Promise<void> {
  const failure = describeStartupFailure(error, dataRoot, appRoot);
  try { fs.writeFileSync(path.join(dataRoot, "startup-error.txt"), failure.report); } catch { /* The disk itself may be the problem. */ }
  let copied = false;
  try {
    for (;;) {
      const choice = await prompt.ask(failure, copied);
      if (choice === 1) await prompt.openData();
      else if (choice === 2) { prompt.copy(failure.report); copied = true; }
      else return;
    }
  } catch { /* The start ends either way. */ }
}
