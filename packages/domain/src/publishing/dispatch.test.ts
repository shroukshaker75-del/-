import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDispatchKey,
  DispatchBodySchema,
  fnv1aHex,
  getPostLimit,
  isNonRetryablePublishError,
  isWithinLimit,
  msUntilWindowFrees,
  PUBLISHING_MAX_QUEUED,
  SCHEDULER_TICK_LIMIT,
} from "./dispatch";

test("dispatch body: accepts a full valid payload", () => {
  const parsed = DispatchBodySchema.safeParse({
    platforms: ["TikTok", "YouTube"],
    caption: "hello",
    hashtags: ["a"],
    scheduledFor: "2026-09-25T10:00:00.000Z",
    idempotencyKey: "client-key-123",
  });
  assert.equal(parsed.success, true);
});

test("dispatch body: rejects unknown platforms and oversized caption", () => {
  assert.equal(DispatchBodySchema.safeParse({ platforms: ["Reddit"] }).success, false);
  assert.equal(DispatchBodySchema.safeParse({ caption: "x".repeat(2201) }).success, false);
  assert.equal(DispatchBodySchema.safeParse({}).success, true);
});

test("rate limits: known platforms, safe fallback", () => {
  assert.equal(getPostLimit("TIKTOK"), 10);
  assert.equal(getPostLimit("INSTAGRAM"), 25);
  assert.equal(getPostLimit("YOUTUBE"), 10);
  assert.equal(getPostLimit("NOPE"), 5);
});

test("rate limits: sliding window counting", () => {
  const now = 1_000_000;
  assert.equal(isWithinLimit([], now, 2), true);
  assert.equal(isWithinLimit([now - 1000], now, 2), true);
  assert.equal(isWithinLimit([now - 1000, now - 2000], now, 2), false);
  // expired entries don't count
  assert.equal(isWithinLimit([now - 3_700_000], now, 1), true);
  // future timestamps don't count
  assert.equal(isWithinLimit([now + 5000], now, 1), true);
});

test("rate limits: ms until window frees", () => {
  const now = 1_000_000;
  assert.equal(msUntilWindowFrees([], now), 0);
  assert.equal(msUntilWindowFrees([now - 3_000_000], now), 600_000);
});

test("idempotency: deterministic, order-insensitive, distinct intents differ", () => {
  const base = {
    organizationId: "o1",
    reelId: "r1",
    platforms: ["TikTok", "YouTube"],
    scheduledFor: "2026-01-01T00:00:00.000Z",
    caption: "hi",
  };
  const a = buildDispatchKey(base);
  const b = buildDispatchKey({ ...base, platforms: ["YouTube", "TikTok"] });
  const c = buildDispatchKey({ ...base, caption: "other" });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^dispatch:[0-9a-f]{8}$/);
  assert.equal(fnv1aHex("x"), fnv1aHex("x"));
  assert.notEqual(fnv1aHex("x"), fnv1aHex("y"));
});

test("retry classification: poison vs transient", () => {
  assert.equal(isNonRetryablePublishError("NOT_FOUND"), true);
  assert.equal(isNonRetryablePublishError("CREDENTIALS_MISSING"), true);
  assert.equal(isNonRetryablePublishError("VALIDATION_ERROR"), true);
  assert.equal(isNonRetryablePublishError("RATE_LIMITED"), false);
  assert.equal(isNonRetryablePublishError("ADAPTER_ERROR"), false);
  assert.equal(isNonRetryablePublishError("PROVIDER_REJECTED"), false);
  assert.equal(isNonRetryablePublishError("TIMEOUT"), false);
});

test("backpressure constants are sane", () => {
  assert.ok(PUBLISHING_MAX_QUEUED >= 100);
  assert.ok(SCHEDULER_TICK_LIMIT >= 1 && SCHEDULER_TICK_LIMIT <= PUBLISHING_MAX_QUEUED);
});
