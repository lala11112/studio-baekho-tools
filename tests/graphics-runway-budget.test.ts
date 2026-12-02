import { test } from "node:test";
import assert from "node:assert/strict";
import { graphicsRunwayBudgetIssue, graphicsRunwayReserved } from "../shared/graphics-catalog";
import type { GraphicsWorkspace } from "../shared/graphics";

const task = (provider: string, credits: number) => ({ paidApproval: { provider, credits, requestHash: "h", approvedAt: "2026-12-02T00:00:00.000Z" } });
const workspace = (limit?: number) => ({ tasks: [task("Runway", 50), task("Runway", 30), task("Tripo API", 400), {}], ...(limit === undefined ? {} : { runwayBudget: { limit, setAt: "x" } }) }) as unknown as GraphicsWorkspace;

test("Runway approvals add up and a new video beyond the limit is refused before any upload", () => {
  assert.equal(graphicsRunwayReserved(workspace()), 80);
  assert.equal(graphicsRunwayBudgetIssue(workspace(), 9999), undefined, "without a limit each video is approved on its own");
  assert.equal(graphicsRunwayBudgetIssue(workspace(100), 20), undefined, "reaching the limit exactly is allowed");
  assert.match(graphicsRunwayBudgetIssue(workspace(100), 21)!, /한도 100크레딧.*이미 승인 80, 이번 21.*업로드·제출하지 않았습니다/);
});
