import { test } from "node:test";
import assert from "node:assert/strict";
import { checkForUpdate, isNewer, isReleaseUrl } from "../engine/update-check";

const url = "https://github.com/lala11112/studio-baekho-tools/releases/tag/v0.13.0";
const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test("versions compare by number and malformed ones are never newer", () => {
  for (const [a, b, expected] of [["v0.13.0", "0.12.0", true], ["0.12.10", "0.12.9", true], ["1.0.0", "0.99.99", true], ["0.12.0", "0.12.0", false], ["0.11.9", "0.12.0", false], ["latest", "0.12.0", false], ["0.13", "0.12.0", false]] as const) assert.equal(isNewer(a, b), expected, `${a} ${b}`);
});
test("only release pages of this repository can be opened", () => {
  assert.equal(isReleaseUrl(url), true);
  for (const bad of ["http://github.com/lala11112/studio-baekho-tools/releases/tag/v1", "https://github.com.evil.test/lala11112/studio-baekho-tools/releases/", "https://github.com/someone/else/releases/", "https://user@github.com/lala11112/studio-baekho-tools/releases/", "file:///C:/Windows", "https://github.com/lala11112/studio-baekho-tools/releases/../../../evil/releases", 5, undefined]) assert.equal(isReleaseUrl(bad), false, String(bad));
});
test("the check reports a newer release, the latest version, no release and failures without throwing", async () => {
  assert.deepEqual(await checkForUpdate("0.12.0", reply({ tag_name: "v0.13.0", html_url: url })), { state: "available", current: "0.12.0", version: "0.13.0", url });
  assert.equal((await checkForUpdate("0.13.0", reply({ tag_name: "v0.13.0", html_url: url }))).state, "latest");
  assert.equal((await checkForUpdate("0.12.0", reply({ tag_name: "v0.13.0", html_url: url, prerelease: true }))).state, "latest");
  assert.equal((await checkForUpdate("0.12.0", reply({}, 404))).state, "none");
  for (const bad of [reply({ tag_name: "v9.0.0", html_url: "https://evil.test/" }), reply({}, 500), reply({}, 403), (async () => { throw Error("offline"); }) as unknown as typeof fetch]) assert.equal((await checkForUpdate("0.12.0", bad)).state, "error");
});
