import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyPublishResult,
  decideFailureAction,
  shouldReleaseJobId,
  canReplaceQueuedJob,
} from "./outcome";

test("only a provider-confirmed public result is classified as published", () => {
  const legacy = classifyPublishResult({ ok: true, externalPostId: "p1" });
  assert.equal(legacy.kind, "published");

  const draft = classifyPublishResult({
    ok: true,
    externalPostId: "p2",
    delivery: "DRAFT",
    publiclyVisible: false,
    note: "Uploaded to drafts — not public.",
  });
  assert.equal(draft.kind, "not_public");
  if (draft.kind !== "not_public") return;
  assert.equal(draft.delivery, "DRAFT");
  assert.match(draft.detail, /not public/i);

  const publicPost = classifyPublishResult({
    ok: true,
    externalPostId: "p3",
    delivery: "PUBLIC",
    publiclyVisible: true,
  });
  assert.equal(publicPost.kind, "published");
});

test("retryable failures only retry while attempts remain", () => {
  assert.equal(
    decideFailureAction({ attemptsMade: 0, attempts: 3, retryable: true }),
    "retry",
  );
  assert.equal(
    decideFailureAction({ attemptsMade: 2, attempts: 3, retryable: true }),
    "fail",
  );
  assert.equal(
    decideFailureAction({ attemptsMade: 0, attempts: 3, retryable: false }),
    "fail",
  );
  assert.equal(
    decideFailureAction({
      attemptsMade: 0,
      attempts: 3,
      retryable: true,
      nonRetryableCode: true,
    }),
    "fail",
  );
  // A job added without attempts (web retry) gets exactly one run.
  assert.equal(
    decideFailureAction({ attemptsMade: 0, attempts: 1, retryable: true }),
    "fail",
  );
});

test("terminal jobs release the stable id at the right time", () => {
  assert.equal(
    shouldReleaseJobId({ completed: true, attemptsMade: 0, attempts: 3 }),
    true,
  );
  assert.equal(
    shouldReleaseJobId({ completed: false, attemptsMade: 1, attempts: 3 }),
    false,
  );
  assert.equal(
    shouldReleaseJobId({ completed: false, attemptsMade: 3, attempts: 3 }),
    true,
  );
  assert.equal(
    shouldReleaseJobId({ completed: false, attemptsMade: 1, attempts: 1 }),
    true,
  );
  assert.equal(canReplaceQueuedJob("failed"), true);
  assert.equal(canReplaceQueuedJob("completed"), true);
  assert.equal(canReplaceQueuedJob("active"), false);
  assert.equal(canReplaceQueuedJob("delayed"), false);
  assert.equal(canReplaceQueuedJob(null), false);
});
