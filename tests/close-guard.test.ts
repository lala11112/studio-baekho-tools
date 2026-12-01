import { test } from "node:test";
import assert from "node:assert/strict";
import { createCloseGuard } from "../electron/close-guard";

function fixture(over: { busy?: boolean; map?: boolean; quit?: boolean; closeMap?: boolean } = {}) {
  const log: string[] = [];
  let map = over.map ?? true;
  const guard = createCloseGuard({
    isDisposed: () => false,
    hasActiveWork: () => over.busy ?? true,
    confirmQuit: async () => { log.push("ask"); return over.quit ?? true; },
    mapOpen: () => map,
    closeMap: async () => { log.push("map"); if (over.closeMap === false) return false; map = false; return true; },
    closeWindow: () => { log.push("close"); request(); },
  });
  function request() {
    let prevented = false;
    guard({ preventDefault: () => { prevented = true; } });
    if (!prevented) log.push("closed");
    return prevented;
  }
  return { log, request, mapOpen: () => map, flush: () => new Promise(r => setTimeout(r, 5)) };
}
test("keeping running work never closes the map", async () => {
  const f = fixture({ quit: false });
  assert.equal(f.request(), true); await f.flush();
  assert.deepEqual(f.log, ["ask"]); assert.equal(f.mapOpen(), true);
  f.request(); await f.flush();
  assert.deepEqual(f.log, ["ask", "ask"], "the question is asked again on the next attempt");
});
test("the map is closed only after quitting was confirmed, then the window closes once", async () => {
  const f = fixture();
  f.request(); f.request(); await f.flush();
  assert.deepEqual(f.log, ["ask", "map", "close", "closed"]);
});
test("keeping the map open cancels the quit even without running work", async () => {
  const f = fixture({ busy: false, closeMap: false });
  f.request(); await f.flush();
  assert.deepEqual(f.log, ["map"]); assert.equal(f.mapOpen(), true);
});
test("an idle app without the map closes immediately", () => {
  const f = fixture({ busy: false, map: false });
  assert.equal(f.request(), false); assert.deepEqual(f.log, ["closed"]);
});
