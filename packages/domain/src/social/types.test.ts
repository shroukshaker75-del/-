import test from "node:test";
import assert from "node:assert/strict";
import {
  PLATFORM_GUIDANCE,
  PLATFORM_LABELS,
  PLATFORM_TYPE_SUGGESTIONS,
  SOCIAL_PLATFORMS,
  SocialPlatformSchema,
} from "./catalog";
import {
  DEFAULT_PUBLISH_PERMISSIONS,
  PublishTargetsRequestSchema,
  SocialAccountRequestSchema,
  SocialAccountUpdateSchema,
} from "./types";

// ─── social/types.test.ts — platform membership, registry + target validation ─

test("SOCIAL_PLATFORMS covers the 8 supported platforms and rejects outsiders", () => {
  assert.equal(SOCIAL_PLATFORMS.length, 8);
  assert.deepEqual(SocialPlatformSchema.options, [...SOCIAL_PLATFORMS]);
  assert.equal(SocialPlatformSchema.safeParse("INSTAGRAM").success, true);
  assert.equal(SocialPlatformSchema.safeParse("THREADS").success, true);
  assert.equal(SocialPlatformSchema.safeParse("SNAPCHAT").success, true);
  assert.equal(SocialPlatformSchema.safeParse("PINTEREST").success, false);
});

test("PLATFORM_LABELS and GUIDANCE cover every platform", () => {
  for (const platform of SOCIAL_PLATFORMS) {
    assert.ok(PLATFORM_LABELS[platform]?.length > 0, `missing label for ${platform}`);
    assert.ok(PLATFORM_GUIDANCE[platform]?.length > 0, `missing guidance for ${platform}`);
    assert.ok((PLATFORM_TYPE_SUGGESTIONS[platform] ?? []).length > 0);
  }
});

test("SocialAccountRequestSchema accepts a full account and defaults status", () => {
  const parsed = SocialAccountRequestSchema.parse({
    platform: "TIKTOK",
    accountId: "tiktok_123",
    username: "@businessofficial",
    type: "Business",
    connectedBy: "Ahmed",
    permissions: ["POST", "SCHEDULE"],
  });
  assert.equal(parsed.status, "ACTIVE");
  assert.deepEqual(parsed.permissions, ["POST", "SCHEDULE"]);
});

test("SocialAccountRequestSchema allows missing accountId (manual handle) but rejects missing username/platform", () => {
  assert.equal(SocialAccountRequestSchema.safeParse({ platform: "X", username: "@biz" }).success, true);
  assert.equal(SocialAccountRequestSchema.safeParse({ platform: "X", username: "" }).success, false);
  assert.equal(SocialAccountRequestSchema.safeParse({ username: "@biz" }).success, false);
  assert.equal(
    SocialAccountRequestSchema.safeParse({ platform: "X", accountId: "x_1", username: "@" }).success,
    false,
  );
});

test("default publish permissions are exactly POST", () => {
  assert.deepEqual(DEFAULT_PUBLISH_PERMISSIONS, ["POST"]);
});

test("SocialAccountUpdateSchema requires at least one field", () => {
  assert.equal(SocialAccountUpdateSchema.safeParse({}).success, false);
  assert.equal(SocialAccountUpdateSchema.safeParse({ username: "@business" }).success, true);
});

test("PublishTargetsRequestSchema rejects duplicate accounts but allows zero targets", () => {
  assert.equal(PublishTargetsRequestSchema.safeParse({ targets: [] }).success, true);
  const dup = PublishTargetsRequestSchema.safeParse({
    targets: [{ accountId: "a1" }, { accountId: "a1" }],
  });
  assert.equal(dup.success, false);
  assert.ok(JSON.stringify(dup.error?.issues ?? []).includes("more than once"));
});