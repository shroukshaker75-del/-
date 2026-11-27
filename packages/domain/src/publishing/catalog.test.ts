import test from "node:test";
import assert from "node:assert/strict";
import {
  REVIEW_VERDICTS,
  REVIEW_SEVERITIES,
  aggregateAssetStatus,
  canSchedule,
  isApprovable,
  isAssetTerminal,
  isPublishTargetTerminal,
} from "./catalog";

test("publishing lifecycle: isApprovable excludes non-draft states", () => {
  assert.equal(isApprovable("DRAFT"), true);
  assert.equal(isApprovable("IN_REVIEW"), true);
  assert.equal(isApprovable("APPROVED"), false);
  assert.equal(isApprovable("SCHEDULED"), false);
  assert.equal(isApprovable("PUBLISHING"), false);
  assert.equal(isApprovable("PUBLISHED"), false);
});

test("publishing lifecycle: canSchedule requires approval or pipeline progress", () => {
  assert.equal(canSchedule("APPROVED"), true);
  assert.equal(canSchedule("SCHEDULED"), true);
  assert.equal(canSchedule("PUBLISHING"), true);
  assert.equal(canSchedule("DRAFT"), false);
  assert.equal(canSchedule("IN_REVIEW"), false);
});

test("publishing lifecycle: terminal predicates", () => {
  assert.equal(isAssetTerminal("PUBLISHED"), true);
  assert.equal(isAssetTerminal("SUPERSEDED"), true);
  assert.equal(isAssetTerminal("SCHEDULED"), false);
  assert.equal(isPublishTargetTerminal("PUBLISHED"), true);
  assert.equal(isPublishTargetTerminal("FAILED"), true);
  assert.equal(isPublishTargetTerminal("PUBLISHING"), false);
});

test("publishing lifecycle: aggregate -- any PUBLISHING wins", () => {
  assert.equal(
    aggregateAssetStatus([{ status: "PUBLISHED" }, { status: "PUBLISHING" }]),
    "PUBLISHING",
  );
});

test("publishing lifecycle: aggregate -- all PUBLISHED = PUBLISHED", () => {
  assert.equal(
    aggregateAssetStatus([{ status: "PUBLISHED" }, { status: "PUBLISHED" }]),
    "PUBLISHED",
  );
});

test("publishing lifecycle: aggregate -- any SCHEDULED/QUEUED = SCHEDULED", () => {
  assert.equal(
    aggregateAssetStatus([{ status: "PUBLISHED" }, { status: "SCHEDULED" }]),
    "SCHEDULED",
  );
  assert.equal(aggregateAssetStatus([{ status: "QUEUED" }]), "SCHEDULED");
});

test("publishing lifecycle: aggregate -- no targets falls back to baseline", () => {
  assert.equal(aggregateAssetStatus([], "APPROVED"), "APPROVED");
});

test("publishing lifecycle: catalog constants are stable", () => {
  assert.deepEqual(REVIEW_VERDICTS, ["PASS", "REVISE"]);
  assert.deepEqual(REVIEW_SEVERITIES, ["LOW", "MEDIUM", "HIGH"]);
});