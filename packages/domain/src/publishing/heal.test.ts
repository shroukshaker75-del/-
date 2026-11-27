import test from "node:test";
import assert from "node:assert/strict";
import {
  decideHeal,
  errorCodeOf,
  explainPublishError,
  HEAL_MAX_ATTEMPTS,
  healAttempts,
  TargetControlSchema,
  withHealAttempt,
} from "./heal";

test("target control: valid actions pass, reschedule time is free-form ISO", () => {
  assert.equal(TargetControlSchema.safeParse({ action: "pause" }).success, true);
  assert.equal(TargetControlSchema.safeParse({ action: "retry" }).success, true);
  assert.equal(
    TargetControlSchema.safeParse({ action: "reschedule", scheduledFor: "2026-10-01T10:00:00Z" }).success,
    true,
  );
  assert.equal(TargetControlSchema.safeParse({ action: "nuke" }).success, false);
  assert.equal(TargetControlSchema.safeParse({}).success, false);
});

test("heal attempts: counted from the error suffix, capped", () => {
  assert.equal(healAttempts(null), 0);
  assert.equal(healAttempts("TIMEOUT: x"), 0);
  assert.equal(healAttempts("TIMEOUT: x (heal 2)"), 2);
  assert.equal(withHealAttempt("TIMEOUT: x (heal 2)"), "TIMEOUT: x (heal 3)");
  assert.ok(HEAL_MAX_ATTEMPTS >= 1);
});

test("error codes: prefix before first colon", () => {
  assert.equal(errorCodeOf(null), "UNKNOWN");
  assert.equal(errorCodeOf("RATE_LIMITED: slow down"), "RATE_LIMITED");
  assert.equal(errorCodeOf("weird"), "weird");
});

test("explanations: plain language with a next step", () => {
  for (const code of [
    "CREDENTIALS_MISSING: no token",
    "RATE_LIMITED: slow",
    "TIMEOUT: t",
    "PROVIDER_REJECTED: auth",
    "MEDIA_UNAVAILABLE: gone",
    "VALIDATION_ERROR: bad",
    null,
  ]) {
    const e = explainPublishError(code);
    assert.ok(e.title.length > 10, code ?? "null");
    assert.ok(e.next.length > 10, code ?? "null");
  }
  assert.match(explainPublishError("CREDENTIALS_MISSING: x").title, /login|connect/i);
});

test("decideHeal: policy per code with attempt cap", () => {
  assert.deepEqual(decideHeal("RATE_LIMITED: slow").kind, "retry");
  assert.deepEqual(decideHeal("TIMEOUT: t").kind, "retry");
  assert.deepEqual(decideHeal("CREDENTIALS_MISSING: x").kind, "credential-check");
  assert.deepEqual(decideHeal("VALIDATION_ERROR: x").kind, "human");
  assert.deepEqual(decideHeal("QUARANTINED: stale slot").kind, "human");
  assert.deepEqual(decideHeal("TIMEOUT: x (heal 3)").kind, "human");
  assert.deepEqual(decideHeal("TIMEOUT: x (heal 2)").kind, "retry");
  // A token can be valid while publish scopes are missing. Without the cap
  // the credential-check path would refresh + reschedule forever.
  assert.deepEqual(decideHeal("CREDENTIALS_MISSING: x (heal 3)").kind, "human");
  assert.deepEqual(decideHeal("CREDENTIALS_MISSING: x (heal 2)").kind, "credential-check");
});
