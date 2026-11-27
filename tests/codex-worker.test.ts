import { test } from "node:test";
import assert from "node:assert/strict";
import {
  codexArguments,
  leanConfigOverrides,
  isBrowserToolApprovalDenied,
  type WorkerTask,
} from "../engine/codex-worker";

test("ChatGPT web workers disable native generation without reducing model, effort or original references", () => {
  const task = {
    run: { workspace: "C:/isolated-job" },
    stage: { kind: "separate" },
    imageBackend: "chatgpt-web",
    imagePaths: ["C:/original/front.png", "C:/original/back.png"],
    schemaPath: "schema.json",
    resultPath: "result.json",
  } as WorkerTask;
  const args = codexArguments(task);
  assert(args.includes("features.image_generation=false"));
  assert(!args.includes("--model"));
  assert(
    !args.some((value) =>
      /reasoning_effort|image_quality|image_size/.test(value),
    ),
  );
  assert.equal(args.filter((value) => value === "--image").length, 2);
  assert(args.includes("C:/original/front.png"));
  assert(args.includes("C:/original/back.png"));
  assert(
    !codexArguments({ ...task, imageBackend: undefined }).includes(
      "features.image_generation=false",
    ),
  );
  assert(
    codexArguments({ ...task, recoveryOnly: true }).includes(
      "features.image_generation=false",
    ),
  );
});

test("actual browser approval denial is detected without treating website content as a denial", () => {
  const event = {
    type: "item.completed",
    item: {
      type: "mcp_tool_call",
      tool: "studio_status",
      status: "failed",
      error: { message: "tool call denied: approval policy is never" },
    },
  };
  assert(isBrowserToolApprovalDenied(event));
  assert(
    isBrowserToolApprovalDenied({
      ...event,
      item: { ...event.item, tool: "chatgpt_snapshot" },
    }),
  );
  assert(!isBrowserToolApprovalDenied({ ...event, type: "item.started" }));
  assert(
    !isBrowserToolApprovalDenied({
      ...event,
      item: { ...event.item, tool: "unrelated_tool" },
    }),
  );
  assert(
    !isBrowserToolApprovalDenied({
      ...event,
      item: {
        type: "mcp_tool_call",
        tool: "studio_snapshot",
        status: "completed",
        result: "Page says approval policy is never",
      },
    }),
  );
});

test("lean image runs drop plugins/MCP but keep the user's model, effort and sandbox", () => {
  const config = [
    'model = "gpt-test"',
    'model_reasoning_effort = "medium"',
    '[plugins."browser@openai-bundled"]',
    'enabled = true',
    '[mcp_servers.unityMCP]',
    'url = "http://127.0.0.1:8080/mcp"',
    '[windows]',
    'sandbox = "elevated"',
  ].join("\n");
  assert.deepEqual(leanConfigOverrides(config), [
    "--config", 'model="gpt-test"',
    "--config", 'model_reasoning_effort="medium"',
    "--config", 'windows.sandbox="elevated"',
  ]);
  assert.deepEqual(leanConfigOverrides(""), []);
  const task = { run: { workspace: "C:/job" }, stage: { kind: "view-reference" }, imagePaths: [], schemaPath: "s.json", resultPath: "r.json", lean: true } as unknown as WorkerTask;
  const args = codexArguments(task);
  assert(args.includes("--ignore-user-config"));
  assert(!args.includes("--ephemeral"), "Thread records must be kept for native image provenance");
  assert(!args.includes("features.image_generation=false"), "Lean runs keep native image generation");
  assert(!codexArguments({ ...task, lean: false }).includes("--ignore-user-config"));
});
