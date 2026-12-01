import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { transformSync } from "esbuild";
import { createInitialProject } from "../engine/four-tiger-items/domain";
import * as shared from "../shared/four-tiger-items";

// Executes the actual TSX with deterministic hooks and delayed API promises.
// Browser interaction is separately covered by four-tiger-items-smoke.mjs.
function harness(
  file: string,
  name: string,
  api: any,
  seed: any[] = [],
  effects = false,
) {
  let index = 0,
    pending: (() => void)[] = [];
  const states = seed,
    oldDeps: any[] = [],
    cleanup: any[] = [],
    timers = new Map<number, () => void>();
  const hooks = {
    useState(init: any) {
      const n = index++;
      if (!(n in states))
        states[n] = typeof init === "function" ? init() : init;
      return [
        states[n],
        (x: any) => {
          states[n] = typeof x === "function" ? x(states[n]) : x;
        },
      ];
    },
    useRef(init: any) {
      const n = index++;
      return states[n] ?? (states[n] = { current: init });
    },
    useEffect(fn: any, deps: any[]) {
      const n = index++;
      if (
        effects &&
        (!oldDeps[n] || deps.some((x, i) => x !== oldDeps[n][i]))
      ) {
        pending.push(() => {
          cleanup[n]?.();
          cleanup[n] = fn();
        });
        oldDeps[n] = deps;
      }
    },
  };
  const jsx = (type: any, props: any) => ({ type, props }),
    mod = { exports: {} } as any;
  const source = transformSync(fs.readFileSync(file, "utf8"), {
    loader: "tsx",
    format: "cjs",
    jsx: "automatic",
  }).code;
  const require = (id: string) =>
    id === "react"
      ? hooks
      : id === "react/jsx-runtime"
        ? { jsx, jsxs: jsx }
        : id.endsWith(".css")
          ? {}
          : id.includes("FourTigerItemEditor")
            ? { FourTigerItemEditor: "Editor", ItemIcon: "Icon" }
            : id.includes("four-tiger-item-seed")
              ? { itemSeeds: [] }
              : shared;
  vm.runInNewContext(source, {
    module: mod,
    exports: mod.exports,
    require,
    window: { fourTigerItems: api },
    setInterval: (f: () => void) => {
      const id = timers.size + 1;
      timers.set(id, f);
      return id;
    },
    clearInterval: (id: number) => timers.delete(id),
    structuredClone,
    console,
  });
  return {
    states,
    render(props: any) {
      index = 0;
      const tree = mod.exports[name](props);
      const jobs = pending;
      pending = [];
      jobs.forEach((f) => f());
      return tree;
    },
    tick() {
      for (const f of timers.values()) f();
    },
  };
}
const flat = (node: any): any[] =>
  !node || typeof node !== "object"
    ? []
    : Array.isArray(node)
      ? node.flatMap(flat)
      : [node, ...flat(node.props?.children)];
const find = (tree: any, key: string, value: string) => {
  const node = flat(tree).find((x) => x.props?.[key] === value);
  assert.ok(node, `Missing ${key}=${value}`);
  return node.props;
};
const flush = async () => {
  for (let i = 0; i < 18; i++) await Promise.resolve();
};
function project() {
  const p = createInitialProject({
    projectId: "11111111-1111-4111-8111-111111111111",
    name: "A",
    now: "2026-10-12T00:00:00.000Z",
  });
  p.revision = 1;
  return p;
}
function seed(p: any) {
  const states: any[] = [];
  states[1] = p;
  states[2] = p.items[0].candidateKey;
  states[17] = p.iconStyle;
  states[18] = { ...p.ruleProfile.proposed };
  return states;
}
const rootProps = { active: false, navigation: { key: 0 } };

test("changed but unsaved policies cannot adopt the different stored values", () => {
  const p = project(),
    states = seed(p);
  states[18].maxSpCap = 180;
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", {}, states);
  const tree = h.render(rootProps);
  assert.equal(find(tree, "data-testid", "adopt-policies").disabled, true);
});

test("restart with durable running work leaves explicit recovery reachable", () => {
  const p = project();
  p.jobs.push({ status: "running" } as any);
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", {}, seed(p));
  const tree = h.render(rootProps);
  assert.equal(find(tree, "children", "기존 결과 복구").disabled, false);
});

test("a pending save preserves newer edits instead of clearing dirty state", async () => {
  const p = project();
  let release!: (v: boolean) => void, submitted: any;
  const h = harness(
    "src/FourTigerItemEditor.tsx",
    "FourTigerItemEditor",
    {},
    [],
    true,
  );
  let props = {
    project: p,
    item: p.items[0],
    busy: false,
    act: async () => true,
    save: (patch: any) => {
      submitted = patch;
      return new Promise<boolean>((r) => {
        release = r;
      });
    },
  };
  h.render(props);
  let tree = h.render(props);
  find(tree, "aria-label", "아이템 이름").onChange({
    target: { value: "First" },
  });
  tree = h.render(props);
  find(tree, "data-testid", "save-item").onClick();
  props = { ...props, busy: true };
  tree = h.render(props);
  find(tree, "aria-label", "아이템 이름").onChange({
    target: { value: "Second" },
  });
  h.render(props);
  props = { ...props, busy: false, item: { ...p.items[0], ...submitted } };
  release(true);
  await flush();
  h.render(props);
  tree = h.render(props);
  assert.equal(submitted.name, "First");
  assert.equal(find(tree, "aria-label", "아이템 이름").value, "Second");
  assert.equal(h.states[1], true);
});

test("late mutation of project A cannot replace newly opened project B", async () => {
  const p = project(),
    b = structuredClone(p);
  b.projectId = "22222222-2222-4222-8222-222222222222";
  b.name = "B";
  b.items[0].candidateKey = "33333333-3333-4333-8333-333333333333";
  let finish!: (value: any) => void;
  const api = {
    list: async () => [],
    read: async ({ projectId }: any) => (projectId === b.projectId ? b : p),
    reviewItems: () =>
      new Promise((r) => {
        finish = r;
      }),
  };
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", api, seed(p));
  let tree = h.render(rootProps);
  find(tree, "children", "선택 데이터 검토 완료").onClick();
  tree = h.render(rootProps);
  find(tree, "aria-label", "초안 묶음").onChange({
    target: { value: b.projectId },
  });
  await flush();
  assert.equal(h.states[1].name, "B");
  finish(p);
  await flush();
  assert.equal(h.states[1].name, "B");
  assert.ok(h.states[1].items.some((i: any) => i.candidateKey === h.states[2]));
});

test("out-of-order project loads cannot replace the last requested project", async () => {
  const p = project(),
    b = structuredClone(p);
  b.projectId = "22222222-2222-4222-8222-222222222222";
  b.name = "B";
  let release!: (v: any) => void;
  const api = {
    list: async () => [],
    read: ({ projectId }: any) =>
      projectId === p.projectId
        ? new Promise((r) => {
            release = r;
          })
        : Promise.resolve(b),
  };
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", api, seed(p));
  let tree = h.render(rootProps);
  find(tree, "aria-label", "초안 묶음").onChange({
    target: { value: p.projectId },
  });
  tree = h.render(rootProps);
  find(tree, "aria-label", "초안 묶음").onChange({
    target: { value: b.projectId },
  });
  await flush();
  release(p);
  await flush();
  assert.equal(h.states[1].name, "B");
});

test("a delayed polling response cannot roll back a saved project revision", async () => {
  const p = project();
  p.jobs.push({ status: "running" } as any);
  let release!: (v: any) => void;
  const api = {
    list: async () => [],
    validate: async () => ({ issues: [] }),
    read: () =>
      new Promise((r) => {
        release = r;
      }),
    reviewItems: async () => ({ ...p, revision: 3 }),
  };
  const h = harness(
    "src/FourTigerItems.tsx",
    "FourTigerItems",
    api,
    seed(p),
    true,
  );
  let tree = h.render({ ...rootProps, active: true });
  h.tick();
  find(tree, "children", "선택 데이터 검토 완료").onClick();
  await flush();
  assert.equal(h.states[1].revision, 3);
  release(p);
  await flush();
  assert.equal(h.states[1].revision, 3);
});

test("hiding a project opened from the dashboard does not reload and reset its selected item", async () => {
  const p = project();
  let reads = 0;
  const api = {
    list: async () => [],
    validate: async () => ({ issues: [] }),
    read: async () => {
      reads++;
      return p;
    },
  };
  const h = harness(
      "src/FourTigerItems.tsx",
      "FourTigerItems",
      api,
      seed(p),
      true,
    ),
    props = { active: true, navigation: { key: 1, projectId: p.projectId } };
  h.render(props);
  await flush();
  h.states[2] = p.items[3].candidateKey;
  h.render({ ...props, active: false });
  await flush();
  assert.equal(reads, 1);
  assert.equal(h.states[2], p.items[3].candidateKey);
});

test("moving to another item asks first while the open item has unsaved edits", async () => {
  const p = project(),
    states = seed(p);
  states[19] = true;
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", {}, states);
  const openCard = (tree: any, n: number) =>
    flat(
      flat(tree).find((x) => x.props?.["data-testid"] === `item-${p.items[n].itemId}`),
    )
      .find((x) => x.props?.className === "fti-card-open")
      .props.onClick();
  openCard(h.render(rootProps), 3);
  assert.equal(h.states[2], p.items[0].candidateKey, "edits stay on screen");
  // 저장 실패: 이동하지 않는다
  let tree = h.render(rootProps);
  const editor = () =>
    flat(h.render(rootProps)).find((x) => x.type === "Editor").props;
  editor().saveRef.current = async () => false;
  find(tree, "data-testid", "leave-save").onClick();
  await flush();
  assert.equal(h.states[2], p.items[0].candidateKey);
  // 저장 성공: 저장한 뒤 이동한다
  openCard(h.render(rootProps), 3);
  editor().saveRef.current = async () => true;
  find(h.render(rootProps), "data-testid", "leave-save").onClick();
  await flush();
  assert.equal(h.states[2], p.items[3].candidateKey);
  // 버리고 이동
  h.states[19] = true;
  openCard(h.render(rootProps), 5);
  assert.equal(h.states[2], p.items[3].candidateKey);
  find(h.render(rootProps), "data-testid", "leave-discard").onClick();
  assert.equal(h.states[2], p.items[5].candidateKey);
  assert.equal(h.states[19], false);
});

test("reopening the project being edited keeps its unsaved item edits", async () => {
  const p = project(),
    states = seed(p);
  states[19] = true;
  let reads = 0;
  const api = {
    list: async () => [],
    validate: async () => ({ issues: [] }),
    read: async () => {
      reads++;
      return p;
    },
  };
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", api, states, true);
  h.render({ active: true, navigation: { key: 7, projectId: p.projectId } });
  await flush();
  assert.equal(reads, 0);
});

test("saving a style that clears reviews needs an explicit confirmation", async () => {
  const p = project(),
    states = seed(p);
  p.items[0].review.state = "reviewed";
  states[17] = "새 화풍";
  let saved = 0;
  const api = {
    list: async () => [],
    updateIconStyle: async () => {
      saved++;
      return { ...p, revision: 2, iconStyle: "새 화풍" };
    },
  };
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", api, states);
  find(h.render(rootProps), "children", "화풍 저장").onClick();
  await flush();
  assert.equal(saved, 0);
  find(h.render(rootProps), "data-testid", "confirm-reset-save").onClick();
  await flush();
  assert.equal(saved, 1);
  assert.equal(find(h.render(rootProps), "children", "정책 저장").disabled, true);
});

test("an unsaved visible item cannot be bulk adopted or exported as if those edits were saved", () => {
  const p = project(),
    states = seed(p);
  states[19] = true;
  states[11] = {
    projectId: p.projectId,
    revision: p.revision,
    issues: [],
    canExport: true,
  };
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", {}, states),
    tree = h.render(rootProps);
  assert.equal(find(tree, "data-testid", "adopt-items").disabled, true);
  assert.equal(find(tree, "data-testid", "export-release").disabled, true);
});

test("검토 해제 sends the existing reset action only for items with review progress", async () => {
  const p = project();
  p.items[0].review.state = "adopted";
  p.items[0].review.dataRevision = p.items[0].contentRevision;
  let sent: any;
  const api = {
    list: async () => [],
    reviewItems: async (input: any) => {
      sent = input;
      return { ...p, revision: 2 };
    },
  };
  const states = seed(p);
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", api, states);
  let tree = h.render(rootProps);
  const reset = find(tree, "data-testid", "reset-items");
  assert.equal(reset.disabled, false);
  reset.onClick();
  await flush();
  assert.equal(sent.action, "reset");
  assert.deepEqual([...sent.candidateKeys], [p.items[0].candidateKey]);
  // An untouched draft has nothing to undo.
  h.states[2] = p.items[1].candidateKey;
  h.states[1] = project();
  tree = h.render(rootProps);
  assert.ok(
    !flat(tree).some((x) => x.props?.["data-testid"] === "reset-items"),
    "검토 해제 is hidden when nothing can be undone",
  );
});

test("filters toggle back to 전체 and 필터 지우기 clears them all", () => {
  const p = project();
  const h = harness("src/FourTigerItems.tsx", "FourTigerItems", {}, seed(p));
  let tree = h.render(rootProps);
  const wood = flat(tree).find(
    (x) => x.props?.["aria-pressed"] === false && x.props?.children === "목",
  );
  assert.ok(wood, "wood filter");
  wood.props.onClick();
  assert.equal(h.states[4], "wood");
  tree = h.render(rootProps);
  flat(tree)
    .find((x) => x.props?.["aria-pressed"] === true && x.props?.children === "목")
    .props.onClick();
  assert.equal(h.states[4], "all");
  h.states[5] = "2";
  tree = h.render(rootProps);
  find(tree, "data-testid", "clear-filters").onClick();
  assert.equal(h.states[5], "all");
});

test("item editor 취소 restores the last saved values without saving", () => {
  const p = project();
  let saved = false;
  const h = harness(
    "src/FourTigerItemEditor.tsx",
    "FourTigerItemEditor",
    {},
    [],
    true,
  );
  const props = {
    project: p,
    item: p.items[0],
    busy: false,
    act: async () => true,
    save: async () => {
      saved = true;
      return true;
    },
    onClose: () => {},
  };
  h.render(props);
  let tree = h.render(props);
  find(tree, "aria-label", "아이템 이름").onChange({ target: { value: "Changed" } });
  tree = h.render(props);
  assert.equal(find(tree, "data-testid", "item-deselect").disabled, true);
  find(tree, "data-testid", "cancel-item").onClick();
  tree = h.render(props);
  assert.equal(find(tree, "aria-label", "아이템 이름").value, p.items[0].name);
  assert.equal(h.states[1], false);
  assert.equal(saved, false);
  assert.equal(find(tree, "data-testid", "item-deselect").disabled, false);
});
