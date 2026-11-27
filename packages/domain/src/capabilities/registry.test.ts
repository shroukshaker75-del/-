import test from "node:test";
import assert from "node:assert/strict";
import {
  CAPABILITIES,
  CAPABILITY_CONFIG_SCHEMAS,
  GOAL_PRESETS,
  getCapability,
  liveCapabilities,
  validateDraft,
  validateStepConfig,
  WORKFLOW_EVENTS,
} from "./index";

test("registry: ids unique, handlers well-formed, statuses honest", () => {
  const ids = CAPABILITIES.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(CAPABILITIES.length >= 15);
  for (const c of CAPABILITIES) {
    if (c.handler.kind === "http") {
      assert.match(c.handler.path, /^\/api\//, `${c.id} http path`);
    }
    if (c.handler.kind === "unavailable" || c.status !== "live") {
      assert.ok(c.statusNote, `${c.id} must explain why it is ${c.status}`);
    }
    assert.ok(CAPABILITY_CONFIG_SCHEMAS[c.id], `${c.id} needs a config schema`);
  }
  assert.ok(liveCapabilities().length >= 10);
  assert.ok(getCapability("video.dispatch")?.requires.some((r) => r.kind === "social-account"));
  assert.ok(!(WORKFLOW_EVENTS as readonly string[]).includes("FAKE_EVENT"));
});

test("goal presets reference live capabilities only", () => {
  for (const g of GOAL_PRESETS) {
    assert.ok(g.capabilityIds.length > 0, g.id);
    for (const id of g.capabilityIds) {
      const cap = getCapability(id);
      assert.ok(cap, `${g.id} → ${id} exists`);
      assert.equal(cap?.status, "live", `${g.id} → ${id} must be live`);
    }
  }
});

test("validateDraft accepts a social growth workflow", () => {
  const result = validateDraft({
    name: "Daily TikTok",
    steps: [
      { id: "gen", capabilityId: "video.generate", config: { prompt: "Fresh roast morning routine" } },
      {
        id: "post",
        capabilityId: "video.dispatch",
        config: { prompt: "ignored", platforms: ["TikTok"] },
      },
    ],
    trigger: { kind: "daily", startAt: new Date().toISOString() },
  });
  assert.equal(result.ok, true, JSON.stringify(result.blockers));
});

test("validateDraft blocks unavailable capabilities and bad triggers", () => {
  const bad = validateDraft({
    name: "x",
    steps: [{ id: "a", capabilityId: "ai.agent-run", config: { prompt: "long enough prompt here" } }],
    trigger: { kind: "event", event: "NOPE" },
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.blockers.some((b) => b.includes("unavailable")));
  assert.ok(bad.blockers.some((b) => b.includes("Unknown event")));
  const short = validateStepConfig("video.generate", { prompt: "tiny" });
  assert.ok(short && short.issues.length > 0);
});
