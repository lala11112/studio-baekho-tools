import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// 공통 모션(src/ui-common.css)은 src/를 못 읽는 별도 페이지(타격감 찾기, 타격 타이밍)에 그대로 붙여 둔다.
// 한쪽만 바뀌면 도구마다 움직임이 달라지므로 내용이 같은지 확인한다.
const START = "/* 공통 모션 — src/ui-common.css와 같은 내용, 바꿀 때 함께 바꾸기 */";
const END = "/* 공통 모션 끝 */";
const common = fs.readFileSync("src/ui-common.css", "utf8").replace(/\r\n/g, "\n").trim();

for (const file of ["Desktop/renderer/styles.css", "Apps/AutoHitTimer/renderer/styles.css"]) {
  test(`${file} carries the same shared motion block as src/ui-common.css`, () => {
    const css = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const start = css.indexOf(START);
    const end = css.indexOf(END);
    assert.ok(start >= 0 && end > start, "shared motion block markers are missing");
    assert.equal(css.slice(start + START.length, end).trim(), common);
  });
}

test("shared motion is loaded by the shell and the map page", () => {
  const main = fs.readFileSync("src/main.tsx", "utf8");
  assert.ok(main.indexOf('import "./ui-common.css";') > main.indexOf('import "./studio-v2.css";'));
  assert.match(fs.readFileSync("Apps/AutoMapPrefabMaker/src/main.ts", "utf8"), /import '\.\.\/\.\.\/\.\.\/src\/ui-common\.css';/);
  for (const page of ["Apps/AutoMapPrefabMaker/index.html", "Desktop/renderer/index.html", "Apps/AutoHitTimer/renderer/index.html"]) {
    assert.match(fs.readFileSync(page, "utf8"), /<html lang="ko" class="bkh-ui m-rerender">/, page);
  }
});

test("shared motion respects reduced motion and never moves the native tool slot", () => {
  assert.match(common, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(common.replace(/\/\*[\s\S]*?\*\//g, ""), /\.bkh-native/);
});
