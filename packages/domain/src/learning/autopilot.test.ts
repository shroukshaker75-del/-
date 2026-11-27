import test from "node:test";
import assert from "node:assert/strict";
import { applyAutopilotGate, describeLimits } from "./autopilot";

test("ASSISTANT never auto-executes", () => {
  const d = applyAutopilotGate("ASSISTANT", true, {}, { action: "increase_budget" });
  assert.equal(d.allowed, false);
  assert.equal(d.needed, "HUMAN_EXECUTES");
});

test("disabled autopilot collapses to ASSISTANT even in AUTOPILOT mode", () => {
  const d = applyAutopilotGate("AUTOPILOT", false, { maxDailySpend: 1000 }, { action: "increase_budget", amount: 500, currentBudget: 300 });
  assert.equal(d.allowed, false);
  assert.equal(d.level, "ASSISTANT");
});

test("COPILOT requires approval before executing", () => {
  const pending = applyAutopilotGate("COPILOT", true, {}, { action: "publish_content" });
  assert.equal(pending.allowed, false);
  assert.equal(pending.needed, "HUMAN_APPROVAL");
  const approved = applyAutopilotGate("COPILOT", true, {}, { action: "publish_content", approved: true });
  assert.equal(approved.allowed, true);
});

test("AUTOPILOT enforces daily spend cap", () => {
  const d = applyAutopilotGate("AUTOPILOT", true, { maxDailySpend: 500 }, { action: "increase_budget", amount: 900, currentBudget: 300 });
  assert.equal(d.allowed, false);
  assert.equal(d.needed, "LIMIT");
});

test("AUTOPILOT enforces max daily budget increase pct", () => {
  const d = applyAutopilotGate("AUTOPILOT", true, { maxDailyBudgetIncreasePct: 10 }, { action: "increase_budget", amount: 350, currentBudget: 300 });
  assert.equal(d.allowed, false);
  assert.equal(d.needed, "LIMIT");
  const ok = applyAutopilotGate("AUTOPILOT", true, { maxDailyBudgetIncreasePct: 10 }, { action: "increase_budget", amount: 320, currentBudget: 300 });
  assert.equal(ok.allowed, true);
});

test("AUTOPILOT blocks actions outside allowed set and publish with approval required", () => {
  const blocked = applyAutopilotGate("AUTOPILOT", true, { allowedActions: ["increase_budget"] }, { action: "launch_ad" });
  assert.equal(blocked.allowed, false);
  const pub = applyAutopilotGate("AUTOPILOT", true, { requireApprovalBeforePublish: true }, { action: "publish_content" });
  assert.equal(pub.allowed, false);
  assert.equal(pub.needed, "HUMAN_APPROVAL");
});

test("describeLimits renders readable constraint list", () => {
  const lines = describeLimits({ maxDailySpend: 500, maxDailyBudgetIncreasePct: 10, requireApprovalBeforePublish: true });
  assert.ok(lines.length >= 3);
  assert.ok(lines.some((l) => l.includes("$500")));
});