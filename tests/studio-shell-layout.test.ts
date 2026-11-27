import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// 셸(홈·실행·결과·설정) 화면 약속: 스크립트가 찾는 이름은 그대로, 긴 목록은 제 상자 안에서만 스크롤.
const shell = fs.readFileSync("src/StudioShell.tsx", "utf8");
const css = fs.readFileSync("src/studio-v2.css", "utf8").replace(/\r\n/g, "\n");

test("shell keeps the ids and labels that smoke scripts query", () => {
  for (const id of ["nav-home", "tool-main", "project-rename", "records-clear-filter", "workspace-modeling", "workspace-bgm", "workspace-four-tiger-items"]) {
    assert.ok(shell.includes(`data-testid="${id}"`), id);
  }
  assert.ok(shell.includes("data-testid={`tool-${tool}`}"));
  assert.ok(shell.includes("data-testid={`nav-${id}`}"));
  // 목록 항목의 접근 이름(스모크: "normal-combo 실험, 타격감 찾기")과 홈 카드 제목 클래스
  assert.ok(shell.includes("aria-label={`${entry.title}, ${toolNames[entry.tool]}, ${entry.status}, 열기`}"));
  assert.match(shell, /className="bkh-entry-title"/);
  assert.match(shell, /className="bkh-crumb-rename"/);
});

test("filters are segmented toggles and the records list scrolls inside its card", () => {
  assert.match(shell, /className="bkh-filter-tabs ui-seg"/);
  assert.match(shell, /className="bkh-status-filter ui-seg"/);
  assert.doesNotMatch(shell, /<select/);
  assert.match(css, /\.bkh-content:has\(> \.bkh-records\) \{[^}]*overflow: hidden;/);
  assert.match(css, /\.bkh-entry-scroll \{[^}]*overflow-y: auto;/);
});

test("empty states end with one primary button", () => {
  const empty = shell.slice(shell.indexOf("function EmptyState"), shell.indexOf("function EntryList"));
  assert.equal((empty.match(/<button/g) ?? []).length, 1);
  assert.match(empty, /bkh-button-primary/);
});

test("the removed '개발 중' badge stays removed", () => {
  assert.match(shell, /function ExperimentalBadge\(\) \{\s*return null;\s*\}/);
});
