import test from "node:test";
import assert from "node:assert/strict";
import { reviewAsset, buildReviewPrompt, ReviewError } from "./review";
import type { ContentReview } from "./types";

const target = {
  type: "short-form-video",
  tone: "energetic",
  hook: "This 3-line fix replaces your morning argument",
  body: "Learn the exact 3-line system to replace the morning fight with your co-founder. Works in 60 seconds.",
  pillar: "Efficiency",
  why: "Evidence: positioning names speed as the flagship benefit and the interview flagged friction with co-founders.",
};

const goodReview: ContentReview = {
  score: 88,
  verdict: "PASS",
  issues: [],
  strengths: ["strong hook"],
  summary: "Release-ready.",
};

test("publishing review: buildReviewPrompt renders copy + channel context", () => {
  const prompt = buildReviewPrompt({
    asset: target,
    channel: { platform: "TIKTOK", displayName: "@brand", audienceNote: "B2B founders" },
  });
  assert.ok(prompt.includes("=== COPY TO REVIEW ==="));
  assert.ok(prompt.includes("destination platform: TIKTOK"));
  assert.ok(prompt.includes("This 3-line fix replaces your morning argument"));
  assert.ok(prompt.includes("STRICT JSON"));
});

test("publishing review: returns structured review on first pass", async () => {
  const generate = async <T>() => goodReview as T;
  const review = await reviewAsset({ layers: { asset: target }, generateStructuredOutput: generate });
  assert.equal(review.verdict, "PASS");
  assert.equal(review.score, 88);
  assert.ok(review.reviewedAt);
});

test("publishing review: repairs once when the model returns a bad shape", async () => {
  let calls = 0;
  const generate = async <T>() => {
    calls += 1;
    if (calls === 1) return { score: "nope", verdict: "PASS" } as T;
    return goodReview as T;
  };
  const review = await reviewAsset({ layers: { asset: target }, generateStructuredOutput: generate });
  assert.equal(calls, 2);
  assert.equal(review.score, 88);
});

test("publishing review: throws ReviewError when repair also fails", async () => {
  const generate = async <T>() => ({ score: "nope" }) as T;
  await assert.rejects(
    reviewAsset({ layers: { asset: target }, generateStructuredOutput: generate }),
    ReviewError,
  );
});

test("publishing review: surfaces generation failure with ReviewError", async () => {
  const generate = async () => {
    throw new Error("stringified request limit exceeded");
  };
  await assert.rejects(
    reviewAsset({ layers: { asset: target }, generateStructuredOutput: generate }),
    /AI review generation failed/,
  );
});
