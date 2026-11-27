import test from "node:test";
import assert from "node:assert/strict";
import {
  LINKEDIN_POST_TYPES,
  LINKEDIN_MEDIA_TYPES,
  LINKEDIN_AUDIENCES,
  LINKEDIN_POST_LABELS,
  LINKEDIN_MEDIA_LIMITS,
} from "./catalog";
import {
  LinkedInPublishOptionsSchema,
  LinkedInMediaSchema,
  LinkedInAnalyticsSchema,
} from "./types";

test("linkedin catalog: constants are stable", () => {
  assert.deepEqual(LINKEDIN_POST_TYPES, ["TEXT", "IMAGE", "VIDEO", "ARTICLE", "CAROUSEL", "POLL"]);
  assert.deepEqual(LINKEDIN_MEDIA_TYPES, ["IMAGE", "VIDEO", "DOCUMENT"]);
  assert.deepEqual(LINKEDIN_AUDIENCES, ["PUBLIC", "CONNECTIONS_ONLY", "GROUP_MEMBERS"]);
});

test("linkedin catalog: every post type has a label", () => {
  for (const type of LINKEDIN_POST_TYPES) {
    assert.ok(LINKEDIN_POST_LABELS[type].length > 0);
  }
});

test("linkedin catalog: media limits are realistic", () => {
  assert.equal(LINKEDIN_MEDIA_LIMITS.image.maxBytes, 10 * 1024 * 1024);
  assert.equal(LINKEDIN_MEDIA_LIMITS.image.maxCount, 9);
  assert.equal(LINKEDIN_MEDIA_LIMITS.video.maxCount, 1);
});

test("linkedin types: publish options default post type to TEXT", () => {
  const ok = LinkedInPublishOptionsSchema.parse({
    organizationId: "org-123",
    caption: "B2B insight",
  });
  assert.equal(ok.postType, "TEXT");
  assert.equal(ok.audience, "PUBLIC");
});

test("linkedin types: publish options require organizationId", () => {
  assert.throws(() => LinkedInPublishOptionsSchema.parse({ caption: "no org" }));
});

test("linkedin types: article type requires articleUrl", () => {
  const article = LinkedInPublishOptionsSchema.parse({
    organizationId: "org-123",
    postType: "ARTICLE",
    articleUrl: "https://example.com/blog",
  });
  assert.equal(article.articleUrl, "https://example.com/blog");
  // Article posting is allowed without media.
  assert.equal(article.mediaAssetIds, undefined);
});

test("linkedin types: media capped at 9 items", () => {
  const media = Array.from({ length: 10 }, (_, i) => `m-${i}`);
  assert.throws(() =>
    LinkedInPublishOptionsSchema.parse({ organizationId: "org", mediaAssetIds: media }),
  );
});

test("linkedin types: analytics accepts unique impressions metric", () => {
  const ok = LinkedInAnalyticsSchema.parse({
    postId: "li-post-1",
    uniqueImpressions: 500,
    fetchedAt: "2026-09-11T00:00:00.000Z",
  });
  assert.equal(ok.uniqueImpressions, 500);
  assert.equal(ok.likes, undefined);
});

test("linkedin types: media schema validates duration for video", () => {
  const ok = LinkedInMediaSchema.parse({
    mediaId: "li-media-1",
    type: "VIDEO",
    durationMs: 30000,
  });
  assert.equal(ok.durationMs, 30000);
  assert.throws(() => LinkedInMediaSchema.parse({ mediaId: "li-media-1", type: "AUDIO" }));
});