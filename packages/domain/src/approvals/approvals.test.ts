import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AGENCY_STAGES,
  INTERNAL_STAGES,
  workflowStages,
  stageIndex,
  canTransition,
  applyDecision,
  stageLabel,
  nextActor,
  flowStatus,
  entityTypeLabel,
  APPROVAL_ENTITY_TYPES,
} from "../approvals/approvals.js";

const actor = (kind: "MANAGER" | "CLIENT" | "SYSTEM") =>
  ({ actor: kind, approved: true } as const);

describe("approval workflow stages", () => {
  it("exposes the two stage chains", () => {
    assert.deepEqual(AGENCY_STAGES, ["AI_DRAFT", "MANAGER_REVIEW", "CLIENT_REVIEW", "APPROVED", "SCHEDULED"]);
    assert.deepEqual(INTERNAL_STAGES, ["AI_DRAFT", "MANAGER_REVIEW", "APPROVED", "SCHEDULED"]);
    assert.deepEqual(workflowStages("AGENCY"), AGENCY_STAGES);
    assert.deepEqual(workflowStages("INTERNAL"), INTERNAL_STAGES);
  });

  it("indexes happy-path stages and marks REJECTED off-chain", () => {
    assert.equal(stageIndex("AI_DRAFT", "AGENCY"), 0);
    assert.equal(stageIndex("CLIENT_REVIEW", "AGENCY"), 2);
    assert.equal(stageIndex("SCHEDULED", "AGENCY"), 4);
    assert.equal(stageIndex("REJECTED", "AGENCY"), -1);
  });
});

describe("applyDecision transition matrix", () => {
  it("submits AI_DRAFT → MANAGER_REVIEW", () => {
    const t = applyDecision({ workflow: "AGENCY", currentStage: "AI_DRAFT", ...actor("MANAGER") });
    assert.equal(t.to, "MANAGER_REVIEW");
  });

  it("manager drives MANAGER_REVIEW", () => {
    const agency = applyDecision({ workflow: "AGENCY", currentStage: "MANAGER_REVIEW", ...actor("MANAGER") });
    assert.equal(agency.to, "CLIENT_REVIEW");
    const internal = applyDecision({ workflow: "INTERNAL", currentStage: "MANAGER_REVIEW", ...actor("MANAGER") });
    assert.equal(internal.to, "APPROVED");
  });

  it("client drives CLIENT_REVIEW → APPROVED", () => {
    const t = applyDecision({ workflow: "AGENCY", currentStage: "CLIENT_REVIEW", ...actor("CLIENT") });
    assert.equal(t.to, "APPROVED");
  });

  it("only the scheduler moves APPROVED → SCHEDULED", () => {
    const t = applyDecision({ workflow: "AGENCY", currentStage: "APPROVED", ...actor("SYSTEM") });
    assert.equal(t.to, "SCHEDULED");
  });

  it("anyone may reject at a live stage", () => {
    const t = applyDecision({ workflow: "AGENCY", currentStage: "CLIENT_REVIEW", actor: "CLIENT", approved: false });
    assert.equal(t.to, "REJECTED");
    const t2 = applyDecision({ workflow: "AGENCY", currentStage: "MANAGER_REVIEW", actor: "MANAGER", approved: false });
    assert.equal(t2.to, "REJECTED");
  });

  it("rejects illegal actor-for-stage moves", () => {
    assert.throws(() => applyDecision({ workflow: "AGENCY", currentStage: "CLIENT_REVIEW", ...actor("MANAGER") }));
    assert.throws(() => applyDecision({ workflow: "AGENCY", currentStage: "MANAGER_REVIEW", ...actor("CLIENT") }));
    assert.throws(() => applyDecision({ workflow: "AGENCY", currentStage: "SCHEDULED", ...actor("SYSTEM") }));
    assert.throws(() => applyDecision({ workflow: "AGENCY", currentStage: "REJECTED", ...actor("MANAGER") }));
  });
});

describe("canTransition guard", () => {
  it("matches the same matrix", () => {
    assert.ok(canTransition({ workflow: "AGENCY", currentStage: "AI_DRAFT", ...actor("MANAGER") }));
    assert.ok(!canTransition({ workflow: "AGENCY", currentStage: "CLIENT_REVIEW", ...actor("MANAGER") }));
    assert.ok(canTransition({ workflow: "AGENCY", currentStage: "CLIENT_REVIEW", ...actor("CLIENT") }));
    assert.ok(!canTransition({ workflow: "AGENCY", currentStage: "APPROVED", ...actor("MANAGER") }));
    assert.ok(canTransition({ workflow: "AGENCY", currentStage: "APPROVED", ...actor("SYSTEM") }));
    assert.ok(!canTransition({ workflow: "AGENCY", currentStage: "SCHEDULED", ...actor("SYSTEM") }));
  });
});

describe("nextActor + flowStatus", () => {
  it("reports who the workflow is waiting on", () => {
    assert.equal(nextActor("AI_DRAFT", "AGENCY"), "MANAGER");
    assert.equal(nextActor("MANAGER_REVIEW", "AGENCY"), "MANAGER");
    assert.equal(nextActor("CLIENT_REVIEW", "AGENCY"), "CLIENT");
    assert.equal(nextActor("APPROVED", "AGENCY"), "SYSTEM");
    assert.equal(nextActor("SCHEDULED", "AGENCY"), "NONE");
    assert.equal(nextActor("REJECTED", "AGENCY"), "NONE");
  });

  it("builds a tick list for an in-flight request", () => {
    const f = flowStatus("CLIENT_REVIEW", "AGENCY");
    assert.equal(f.completed, false);
    assert.equal(f.nextActor, "CLIENT");
    assert.deepEqual(
      f.stages.map((s) => s.state),
      ["done", "done", "current", "pending", "pending"],
    );
    assert.equal(f.stages[2].label, "Client Review");
  });

  it("treats install rejection as the current tick", () => {
    const f = flowStatus("REJECTED", "AGENCY");
    assert.equal(f.rejected, true);
    assert.ok(f.stages.some((s) => s.state === "rejected"));
    assert.equal(f.nextActor, "NONE");
  });

  it("marks completed workflows", () => {
    assert.equal(flowStatus("APPROVED", "AGENCY").completed, true);
    assert.equal(flowStatus("SCHEDULED", "INTERNAL").completed, true);
  });
});

describe("entity types + labels", () => {
  it("covers the planned entity surface", () => {
    assert.deepEqual(APPROVAL_ENTITY_TYPES, [
      "content_asset", "content_batch", "strategy", "campaign", "ad_creative",
      "email", "landing_page", "calendar", "experiment",
    ]);
  });
  it("labels known types and leaves unknown types untouched", () => {
    assert.equal(entityTypeLabel("landing_page"), "Landing Page");
    assert.equal(entityTypeLabel("custom_thing"), "custom_thing");
    assert.equal(stageLabel("MANAGER_REVIEW"), "Manager Review");
    assert.equal(stageLabel("REJECTED"), "Revision Requested");
  });
});