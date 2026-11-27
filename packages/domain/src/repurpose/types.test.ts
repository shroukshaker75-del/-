import test from "node:test";
import assert from "node:assert/strict";
import {
  REPURPOSE_PRESET_TYPES,
  REPURPOSE_STATUSES,
  RepurposeRequestSchema,
  RepurposeStatusSchema,
  makeClipPackOutputSchema,
  isClipTerminal,
  isRepurposeTerminal,
} from "./types";
import { deriveSourceTopic } from "./engine";
import { ASSET_TYPES } from "../content/catalog";
import { REPURPOSE_SYSTEM_PROMPT, buildChannelPackBrief } from "./prompt";

// ─── repurpose/types.test.ts — request validation, clip-pack bounds ─────────

test("REPURPOSE_STATUSES matches the enum and terminal predicates classify correctly", () => {
  assert.deepEqual(RepurposeStatusSchema.options, [...REPURPOSE_STATUSES]);
  assert.equal(isRepurposeTerminal("COMPLETED"), true);
  assert.equal(isRepurposeTerminal("FAILED"), true);
  assert.equal(isRepurposeTerminal("RUNNING"), false);
  assert.equal(isClipTerminal("COMPLETED"), true);
  assert.equal(isClipTerminal("FAILED"), true);
  assert.equal(isClipTerminal("CUTTING"), false);
});

test("REPURPOSE_PRESET_TYPES holds the 5 explicit Feature 18 outputs", () => {
  assert.equal(REPURPOSE_PRESET_TYPES.length, 5);
  assert.deepEqual(
    [...REPURPOSE_PRESET_TYPES].sort(),
    ["INSTAGRAM_CAROUSEL", "LINKEDIN_POST", "X_POST", "BLOG_POST", "NEWSLETTER"].sort(),
  );
});

test("RepurposeRequestSchema defaults assetTypes and tone", () => {
  const parsed = RepurposeRequestSchema.parse({ sourceVideoId: "sv_1" });
  assert.deepEqual(parsed.assetTypes, [...REPURPOSE_PRESET_TYPES]);
  assert.equal(parsed.tone, "PROFESSIONAL");
});

test("RepurposeRequestSchema rejects duplicate assetTypes", () => {
  const result = RepurposeRequestSchema.safeParse({
    sourceVideoId: "sv_1",
    assetTypes: ["BLOG_POST", "BLOG_POST", "LINKEDIN_POST"],
  });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(JSON.stringify(result.error.issues).includes("Duplicate"));
  }
});

test("RepurposeRequestSchema accepts a small override (recipe/editorial expands it)", () => {
  // Design: assetTypes is 0-12 because a recipe or a clips-only run may supply
  // fewer than a full pack — too-few is valid, only >12 and duplicates are not.
  assert.equal(
    RepurposeRequestSchema.safeParse({ sourceVideoId: "sv_1", assetTypes: ["X_POST", "BLOG_POST"] })
      .success,
    true,
  );
  assert.equal(
    RepurposeRequestSchema.safeParse({ sourceVideoId: "sv_1", assetTypes: [] }).success,
    true,
  );
});

test("RepurposeRequestSchema rejects more than 12 assetTypes", () => {
  assert.equal(
    RepurposeRequestSchema.safeParse({
      sourceVideoId: "sv_1",
      assetTypes: [...ASSET_TYPES.slice(0, 13)],
    }).success,
    false,
  );
});

test("makeClipPackOutputSchema enforces duration bounds and the 1s floor", () => {
  const schema = makeClipPackOutputSchema(60_000);
  const ok = schema.safeParse({
    clips: [
      {
        index: 0,
        startMs: 5_000,
        endMs: 18_000,
        title: "The hook",
        hook: "This is a hook",
        caption: "A full caption with CTA.",
        description: "A publish description.",
        hashtags: ["marketing"],
      },
      {
        index: 1,
        startMs: 20_000,
        endMs: 32_000,
        title: "Second beat",
        hook: "And then this happens",
        caption: "Second caption with CTA.",
        description: "Second description.",
        hashtags: [],
      },
      {
        index: 2,
        startMs: 40_000,
        endMs: 55_000,
        title: "The closer",
        hook: "Now you know",
        caption: "Closing caption urging the follow.",
        description: "Closing description.",
        hashtags: ["tips"],
      },
    ],
  });
  assert.equal(ok.success, true);

  const outside = schema.safeParse({
    clips: [{ index: 0, startMs: 55_000, endMs: 70_000, title: "T", hook: "H", caption: "C xxx", description: "D x", hashtags: [] }],
  });
  assert.equal(outside.success, false);
  assert.ok(JSON.stringify(outside.error?.issues ?? []).includes("outside the video duration"));

  const subsecond = schema.safeParse({
    clips: [{ index: 0, startMs: 0, endMs: 500, title: "T", hook: "H", caption: "C xxxx", description: "D xx", hashtags: [] }],
  });
  assert.equal(subsecond.success, false);
  assert.ok(JSON.stringify(subsecond.error?.issues ?? []).includes("at least 1 second"));
});

test("deriveSourceTopic caps the topic at 80 chars", () => {
  const summary = {
    oneLiner: "A sufficiently long one-liner about marketing automation basics.",
    highlights: ["A highlight worth keeping here."],
    topic: "x".repeat(120),
    keywords: [],
  };
  const topic = deriveSourceTopic(summary);
  assert.equal(topic.length, 80);
});

test("repurpose prompt surfaces the system directive and the clip hooks", () => {
  assert.ok(REPURPOSE_SYSTEM_PROMPT.includes("repurposing strategist"));
  const brief = buildChannelPackBrief({
    summary: {
      oneLiner: "A study in effective short-video repurposing.",
      highlights: ["Clips win.", "Metadata publishes."],
      topic: "Short-video repurposing",
      keywords: ["video"],
    },
    clips: [
      {
        index: 0,
        startMs: 0,
        endMs: 10_000,
        title: "The hook",
        hook: "Do this one thing",
        caption: "Caption body.",
        description: "Description.",
        hashtags: ["clips"],
      },
    ],
  });
  assert.ok(brief.includes("Do this one thing"));
  assert.ok(brief.includes("Short-video repurposing"));
});