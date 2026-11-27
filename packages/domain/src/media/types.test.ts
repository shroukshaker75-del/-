import test from "node:test";
import assert from "node:assert/strict";
import { IMAGE_TYPES } from "./catalog";
import {
  MediaEvidenceSchema,
  MediaImageRequestSchema,
  MediaVideoRequestSchema,
} from "./types";

// ─── types.test.ts — per-type request refinements + evidence schema ──────────

const VALID_IMAGE_REQUEST = {
  type: "PHOTO_STUDIO_SHOT",
  sourceImageId: "img_1",
};

const VALID_GRAPHIC_REQUEST = {
  type: "GRAPHIC_INSTAGRAM_POST",
  brief: "launch post for the slim wallet",
};

test("photo request without sourceImageId fails with the source-image issue", () => {
  const result = MediaImageRequestSchema.safeParse({
    type: "PHOTO_STUDIO_SHOT",
  });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some((issue) =>
        issue.message.includes("Product photo types require a source image"),
      ),
    );
  }
});

test("graphic request without brief fails with the brief issue", () => {
  const result = MediaImageRequestSchema.safeParse({
    type: "GRAPHIC_INSTAGRAM_POST",
  });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some((issue) =>
        issue.message.includes("Social graphics require a brief"),
      ),
    );
  }
});

test("valid photo request (with source) parses", () => {
  assert.equal(
    MediaImageRequestSchema.safeParse(VALID_IMAGE_REQUEST).success,
    true,
  );
});

test("valid graphic request (with brief) parses", () => {
  assert.equal(
    MediaImageRequestSchema.safeParse(VALID_GRAPHIC_REQUEST).success,
    true,
  );
});

test("photo request with source AND brief parses (brief optional for photos)", () => {
  assert.equal(
    MediaImageRequestSchema.safeParse({
      type: "PHOTO_LIFESTYLE_SHOT",
      sourceImageId: "img_1",
      brief: "on a sunlit café table",
    }).success,
    true,
  );
});

test("invalid image type fails", () => {
  const result = MediaImageRequestSchema.safeParse({
    type: "SONNET",
    sourceImageId: "img_1",
  });
  assert.equal(result.success, false);
});

test("provider defaults to gemini and accepts every free provider", () => {
  assert.equal(
    MediaImageRequestSchema.safeParse(VALID_GRAPHIC_REQUEST).success,
    true,
  );

  const withGemini = MediaImageRequestSchema.safeParse({
    ...VALID_GRAPHIC_REQUEST,
    provider: "gemini",
  });
  assert.equal(withGemini.success, true);
  if (withGemini.success) assert.equal(withGemini.data.provider, "gemini");

  const pollinations = MediaImageRequestSchema.safeParse({
    ...VALID_GRAPHIC_REQUEST,
    provider: "pollinations",
    model: "black-forest-labs/flux.1-schnell",
  });
  assert.equal(pollinations.success, true);
  if (pollinations.success) {
    assert.equal(pollinations.data.provider, "pollinations");
    assert.equal(pollinations.data.model, "black-forest-labs/flux.1-schnell");
  }

  assert.equal(
    MediaImageRequestSchema.safeParse({
      ...VALID_GRAPHIC_REQUEST,
      provider: "somewhere",
    }).success,
    false,
  );
});

test("empty provider field falls back to the gemini default", () => {
  const result = MediaImageRequestSchema.parse(VALID_GRAPHIC_REQUEST);
  assert.equal(result.provider, "gemini");
});

test("photo request accepts optional instructions, trimmed and capped at 500", () => {
  const withInstructions = MediaImageRequestSchema.safeParse({
    ...VALID_IMAGE_REQUEST,
    instructions: "  lay it on wet slate, soft morning light  ",
  });
  assert.equal(withInstructions.success, true);
  if (withInstructions.success) {
    assert.equal(
      withInstructions.data.instructions,
      "lay it on wet slate, soft morning light",
    );
  }

  const tooLong = MediaImageRequestSchema.safeParse({
    ...VALID_IMAGE_REQUEST,
    instructions: "x".repeat(600),
  });
  assert.equal(tooLong.success, false);
});

test("every photo type without a source fails; every graphic type without a brief fails", () => {
  for (const type of IMAGE_TYPES) {
    const result = MediaImageRequestSchema.safeParse({ type });
    assert.equal(
      result.success,
      false,
      `${type} must fail its per-type requirement (source for photos, brief for graphics)`,
    );
  }
});

test("valid video request parses; invalid type/format rejected", () => {
  const valid = MediaVideoRequestSchema.safeParse({
    type: "TALKING_HEAD",
    format: "SHORT",
    brief: "explain why the wallet is slimmer",
  });
  assert.equal(valid.success, true);

  const badType = MediaVideoRequestSchema.safeParse({
    type: "SONNET",
    format: "SHORT",
    brief: "explain why the wallet is slimmer",
  });
  assert.equal(badType.success, false);

  const badFormat = MediaVideoRequestSchema.safeParse({
    type: "TALKING_HEAD",
    format: "IMAX",
    brief: "explain why the wallet is slimmer",
  });
  assert.equal(badFormat.success, false);

  const shortBrief = MediaVideoRequestSchema.safeParse({
    type: "TALKING_HEAD",
    format: "SHORT",
    brief: "hi",
  });
  assert.equal(shortBrief.success, false);
});

test("valid media evidence parses; invalid kind rejected", () => {
  const valid = MediaEvidenceSchema.safeParse({
    strategyId: "strategy_1",
    personaIds: ["persona_1"],
    brandBookId: "book_1",
    kind: "IMAGE",
    type: "PHOTO_STUDIO_SHOT",
  });
  assert.equal(valid.success, true);

  const badKind = MediaEvidenceSchema.safeParse({
    strategyId: "strategy_1",
    personaIds: ["persona_1"],
    kind: "AUDIO",
    type: "PHOTO_STUDIO_SHOT",
  });
  assert.equal(badKind.success, false);
});
