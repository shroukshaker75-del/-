import test from "node:test";
import assert from "node:assert/strict";
import {
  META_TARGETS,
  META_MEDIA_TYPES,
  META_POST_TYPES,
  META_TARGET_LABELS,
  META_INSIGHT_METRICS,
} from "./catalog";
import {
  MetaPublishOptionsSchema,
  MetaMediaSchema,
  MetaInsightsSchema,
  MetaCommentSchema,
} from "./types";

test("meta catalog: constants are stable", () => {
  assert.deepEqual(META_TARGETS, ["FACEBOOK_PAGE", "INSTAGRAM_FEED", "INSTAGRAM_STORY"]);
  assert.deepEqual(META_MEDIA_TYPES, ["IMAGE", "VIDEO", "GIF"]);
  assert.deepEqual(META_POST_TYPES, ["TEXT", "IMAGE", "VIDEO", "LINK", "CAROUSEL", "STORY"]);
});

test("meta catalog: every target has a human label", () => {
  for (const target of META_TARGETS) {
    assert.ok(META_TARGET_LABELS[target].length > 0);
  }
});

test("meta catalog: insight metrics map to Graph API names", () => {
  assert.equal(META_INSIGHT_METRICS.impressions, "impressions");
  assert.equal(META_INSIGHT_METRICS.comments, "post_comments_count");
});

test("meta types: publish options accept captions, hashtags and target", () => {
  const ok = MetaPublishOptionsSchema.parse({
    target: "INSTAGRAM_FEED",
    caption: "Launch day!",
    hashtags: ["#launch", "#meta"],
  });
  assert.equal(ok.target, "INSTAGRAM_FEED");
  assert.equal(ok.caption, "Launch day!");
});

test("meta types: publish options reject unknown target", () => {
  assert.throws(() => MetaPublishOptionsSchema.parse({ target: "SNAPCHAT" }));
});

test("meta types: publish options cap media to 10 assets", () => {
  const media = Array.from({ length: 11 }, (_, i) => `asset-${i}`);
  assert.throws(() => MetaPublishOptionsSchema.parse({ target: "INSTAGRAM_FEED", mediaAssetIds: media }));
});

test("meta types: insights accept optional engagement stats", () => {
  const ok = MetaInsightsSchema.parse({
    postId: "post_1",
    impressions: 1000,
    fetchedAt: "2026-09-11T00:00:00.000Z",
  });
  assert.equal(ok.impressions, 1000);
  assert.equal(ok.shares, undefined);
});

test("meta types: insights require fetchedAt timestamp", () => {
  assert.throws(() => MetaInsightsSchema.parse({ postId: "post_1" }));
});

test("meta types: media schema validates type enum", () => {
  const ok = MetaMediaSchema.parse({ mediaId: "fb-media-1", type: "IMAGE" });
  assert.equal(ok.type, "IMAGE");
  assert.throws(() => MetaMediaSchema.parse({ mediaId: "fb-media-1", type: "PDF" }));
});

test("meta types: comments require author and created time", () => {
  const ok = MetaCommentSchema.parse({
    commentId: "c1",
    authorName: "Jane",
    text: "Great post!",
    createdAt: "2026-09-11T00:00:00.000Z",
  });
  assert.equal(ok.authorName, "Jane");
  assert.throws(() => MetaCommentSchema.parse({ commentId: "c1", authorName: "Jane", text: "hi" }));
});