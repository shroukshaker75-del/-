import { test } from "node:test";
import assert from "node:assert/strict";

import { lastStructuredUsage } from "./shared";

// These workers call `getLLMGateway()` raw rather than wrapping it in
// `MeteredGateway`, so `lastStructuredUsage` is the only thing standing between
// their `AiUsage` rows and a hardcoded zero. The bug it replaced had every one
// of these call sites reporting `promptTokens: 0`, which made the entire worker
// side of the ledger — and every spend cap summing it — read as free.
//
// These tests only cover the reader's edge cases. They deliberately do not need
// a gateway, a provider, Redis or a database, so they stay runnable anywhere:
// the file imports `./shared` for the pure function only.

test("reads prompt, completion and total off the gateway", () => {
  const usage = lastStructuredUsage({
    lastStructuredUsage: { promptTokens: 1892, completionTokens: 640, totalTokens: 2532 },
  });
  assert.deepEqual(usage, { promptTokens: 1892, completionTokens: 640, totalTokens: 2532 });
});

test("a gateway with no recorded call reports zeros, not undefined", () => {
  // Prisma would reject `undefined` on a required Int column; a hardcoded zero
  // is the honest answer for a call that threw before the provider saw it.
  for (const gateway of [undefined, null, {}, { lastStructuredUsage: undefined }]) {
    assert.deepEqual(lastStructuredUsage(gateway), {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    });
  }
});

test("a missing total is reconstructed from the two halves", () => {
  // Several OpenAI-compatible providers report prompt + completion and omit the
  // total. Undercounting it would silently understate every spend cap.
  assert.deepEqual(
    lastStructuredUsage({ lastStructuredUsage: { promptTokens: 100, completionTokens: 50 } }),
    { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
  );
});

test("a partially reported call does not lose the half it did report", () => {
  // A provider that reports only prompt tokens (or only completion) must still
  // report what it measured, rather than discarding the whole row.
  assert.deepEqual(
    lastStructuredUsage({ lastStructuredUsage: { promptTokens: 10 } }),
    { promptTokens: 10, completionTokens: 0, totalTokens: 10 },
  );
  assert.deepEqual(
    lastStructuredUsage({ lastStructuredUsage: { completionTokens: 7 } }),
    { promptTokens: 0, completionTokens: 7, totalTokens: 7 },
  );
});

test("non-finite numbers become 0 instead of poisoning the Int column", () => {
  // NaN/Infinity survive a JSON round-trip from some provider SDKs and would
  // make Prisma reject the whole insert, losing the latency and success fields
  // too. The total falls back to the two finite halves.
  const usage = lastStructuredUsage({
    lastStructuredUsage: { promptTokens: NaN, completionTokens: 5, totalTokens: Infinity },
  });
  assert.deepEqual(usage, { promptTokens: 0, completionTokens: 5, totalTokens: 5 });
  assert.ok(Object.values(usage).every(Number.isFinite));
});

test("numeric strings from JSON providers are coerced, not dropped", () => {
  assert.deepEqual(
    lastStructuredUsage({
      lastStructuredUsage: { promptTokens: "7", completionTokens: "3", totalTokens: "10" },
    }),
    { promptTokens: 7, completionTokens: 3, totalTokens: 10 },
  );
});

test("a total of 0 is kept as 0 rather than replaced by the sum", () => {
  // 0 is a real (if odd) provider report; only a missing or non-finite total
  // should be reconstructed, so the "||" fallback cannot mask a genuine zero.
  assert.deepEqual(
    lastStructuredUsage({
      lastStructuredUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    }),
    { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
  );
});

test("the returned object is a copy, not the gateway's own mutable state", () => {
  // Call sites spread this straight into `recordUsage`. Handing back the live
  // object would let a later mutation on the gateway rewrite an already-sent
  // ledger row.
  const live = { lastStructuredUsage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
  const usage = lastStructuredUsage(live);
  assert.notEqual(usage, live.lastStructuredUsage);
  live.lastStructuredUsage.promptTokens = 999;
  assert.equal(usage.promptTokens, 10);
});

test("a non-object gateway is tolerated", () => {
  // Defensive only: `getLLMGateway()` always returns a gateway. This keeps the
  // helper from throwing inside a `catch` block, where a throw would replace
  // the real provider error with a confusing one.
  for (const gateway of [42, "nope", true, [], () => {}]) {
    assert.deepEqual(lastStructuredUsage(gateway), {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    });
  }
});
