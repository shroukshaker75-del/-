import test from "node:test";
import assert from "node:assert/strict";
import {
  makeKeyMomentsPlanOutputSchema,
  SourceVideoRequestSchema,
  isTrustedYouTubeUrl,
  TranscriptSchema,
  type KeyMomentsPlan,
} from "./reels-types";

// ─── reels-types.test.ts — YouTube trust, transcript bounds, key-moment rules ─

function validPlan(): KeyMomentsPlan {
  return {
    segments: [
      { index: 0, startMs: 15000, endMs: 30000, title: "The core insight", hook: "This changes everything", caption: "The one sentence your niche needed." },
      { index: 1, startMs: 60000, endMs: 75000, title: "The turnaround", hook: "From stuck to solved", caption: "How the fix actually happens." },
      { index: 2, startMs: 100000, endMs: 115000, title: "The how-to", hook: "3 steps, no fluff", caption: "The exact steps, numbered." },
    ],
  };
}

test("isTrustedYouTubeUrl accepts real YouTube hosts and rejects everything else", () => {
  assert.equal(isTrustedYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), true);
  assert.equal(isTrustedYouTubeUrl("https://youtu.be/dQw4w9WgXcQ"), true);
  assert.equal(isTrustedYouTubeUrl("https://youtube.com/shorts/abc"), true);
  assert.equal(isTrustedYouTubeUrl("https://evil.example.com/watch?v=x"), false);
  assert.equal(isTrustedYouTubeUrl("https://youtube.com@evil.example"), false);
  assert.equal(isTrustedYouTubeUrl("ftp://youtube.com/x"), false);
  assert.equal(isTrustedYouTubeUrl("https://notyoutube.com/x"), false);
});

test("SourceVideoRequestSchema requires a URL for YOUTUBE, forbids it for upload bodies", () => {
  assert.equal(SourceVideoRequestSchema.safeParse({ kind: "UPLOAD" }).success, true);
  assert.equal(SourceVideoRequestSchema.safeParse({ kind: "YOUTUBE", url: "https://youtu.be/abc" }).success, true);
  assert.equal(SourceVideoRequestSchema.safeParse({ kind: "YOUTUBE" }).success, false);
  assert.equal(SourceVideoRequestSchema.safeParse({ kind: "NOPE" }).success, false);
});

test("TranscriptSchema accepts well-formed segments", () => {
  assert.equal(
    TranscriptSchema.safeParse([
      { index: 0, startMs: 0, endMs: 4200, text: "Welcome back." },
      { index: 1, startMs: 4200, endMs: 9000, text: "Here is the secret." },
    ]).success,
    true,
  );
  assert.equal(TranscriptSchema.safeParse([]).success, false);
});

test("key-moment schema accepts a valid plan within duration", () => {
  const schema = makeKeyMomentsPlanOutputSchema(120_000);
  assert.equal(schema.safeParse(validPlan()).success, true);
});

test("key-moment schema rejects out-of-range clips", () => {
  const schema = makeKeyMomentsPlanOutputSchema(120_000);
  const plan = validPlan();
  plan.segments[2].endMs = 130_000;
  const result = schema.safeParse(plan);
  assert.equal(result.success, false);
});

test("key-moment schema rejects sub-second and inverted clips", () => {
  const schema = makeKeyMomentsPlanOutputSchema(120_000);
  const tooShort = validPlan();
  tooShort.segments[0].endMs = tooShort.segments[0].startMs + 500;
  assert.equal(schema.safeParse(tooShort).success, false);

  const inverted = validPlan();
  inverted.segments[1].endMs = inverted.segments[1].startMs - 1;
  assert.equal(schema.safeParse(inverted).success, false);
});

test("key-moment schema requires 3-4 segments", () => {
  const schema = makeKeyMomentsPlanOutputSchema(120_000);
  assert.equal(schema.safeParse({ segments: validPlan().segments.slice(0, 2) }).success, false);
  assert.equal(schema.safeParse({ segments: [] }).success, false);
});