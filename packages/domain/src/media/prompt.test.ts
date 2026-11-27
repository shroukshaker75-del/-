import test from "node:test";
import assert from "node:assert/strict";
import {
  FORMAT_LABELS,
  IMAGE_TYPE_LABELS,
  IMAGE_TYPE_SIZES,
  VIDEO_TYPE_LABELS,
} from "./catalog";
import {
  buildImagePrompt,
  buildRenderPrompt,
  buildVideoPrompt,
} from "./prompt";

// ─── prompt.test.ts — sections, aspect/duration rules, sanitization ──────────

const BRAND_BOOK = {
  voice: "Confident, warm, never corporate-stiff",
  tone: "friendly expert",
  dos: ["show the product in real hands", "natural light"],
  donts: ["stock-photo clichés", "harsh saturated colors"],
  visualDirection: "clean, sunlit, editorial lifestyle",
  photographyStyle: "soft natural light, shallow depth of field",
};

test("image prompt contains the BRAND GUIDELINES section when a brand book is present", () => {
  const prompt = buildImagePrompt({
    type: "PHOTO_STUDIO_SHOT",
    brief: "hero shot for launch",
    brandBook: BRAND_BOOK,
  });
  assert.ok(
    prompt.includes("=== BRAND GUIDELINES (every image follows this) ==="),
  );
  assert.ok(prompt.includes("Voice: Confident, warm, never corporate-stiff"));
  assert.ok(prompt.includes("Don't: stock-photo clichés"));
  assert.ok(prompt.includes("visual equivalents of the brand voice"));
});

test("image prompt without brand book states none provided", () => {
  const prompt = buildImagePrompt({
    type: "GRAPHIC_INSTAGRAM_POST",
    brief: "launch graphic",
  });
  assert.ok(
    prompt.includes("=== BRAND GUIDELINES (every image follows this) ==="),
  );
  assert.ok(prompt.includes("(none provided)"));
});

test("image prompt contains the business context + strategy sections", () => {
  const prompt = buildImagePrompt({
    type: "GRAPHIC_INSTAGRAM_POST",
    brief: "launch graphic",
    brain: { businessName: "Slim Goods", industry: "accessories" },
    strategy: { objective: { statement: "Own the slim wallet niche" } },
  });
  assert.ok(
    prompt.includes("=== BUSINESS CONTEXT (from the Business Brain) ==="),
  );
  assert.ok(prompt.includes("Slim Goods"));
  assert.ok(prompt.includes("=== MARKETING STRATEGY ==="));
  assert.ok(prompt.includes("Own the slim wallet niche"));
});

test("image prompt contains the type label, aspect ratio and guidance", () => {
  const prompt = buildImagePrompt({
    type: "PHOTO_STUDIO_SHOT",
    brief: "hero shot",
  });
  assert.ok(
    prompt.includes(
      `Generate ONE ${IMAGE_TYPE_LABELS.PHOTO_STUDIO_SHOT} image.`,
    ),
  );
  assert.ok(prompt.includes("Aspect ratio 1:1"));
  assert.ok(prompt.includes(IMAGE_TYPE_SIZES.PHOTO_STUDIO_SHOT.size));
  assert.ok(prompt.includes("seamless studio background"));
});

test("photo image prompt carries the reference-image note; graphic prompt does not", () => {
  const photo = buildImagePrompt({
    type: "PHOTO_LIFESTYLE_SHOT",
    brief: "at home",
  });
  assert.ok(
    photo.includes(
      "THE PRODUCT MUST STAY IDENTICAL: keep its exact shape, proportions",
    ),
  );
  assert.ok(photo.includes("Do not redesign the product"));

  const graphic = buildImagePrompt({
    type: "GRAPHIC_INSTAGRAM_POST",
    brief: "launch",
  });
  assert.ok(!graphic.includes("THE PRODUCT MUST STAY IDENTICAL"));
});

test("image prompt appends user instructions sanitized and capped", () => {
  const prompt = buildImagePrompt({
    type: "PHOTO_LIFESTYLE_SHOT",
    brief: "at home",
    instructions: "warm morning light\u0000, coffee on the ledge",
  });
  assert.ok(prompt.includes("User instructions for this image:"));
  assert.ok(prompt.includes("warm morning light"));
  assert.ok(prompt.includes("coffee on the ledge"));
  const capped = buildImagePrompt({
    type: "PHOTO_LIFESTYLE_SHOT",
    instructions: "x".repeat(800),
  });
  assert.ok(
    capped.includes(`User instructions for this image: ${"x".repeat(500)}`),
  );
  assert.ok(!capped.includes("x".repeat(501)));
});

test("image prompt includes brief and productName, sanitized", () => {
  const prompt = buildImagePrompt({
    type: "GRAPHIC_INSTAGRAM_POST",
    brief: "launch our\u0000slim wallet",
    productName: "Slim Wallet Pro",
  });
  assert.ok(prompt.includes("launch our slim wallet"));
  assert.ok(prompt.includes("Product/service in focus: Slim Wallet Pro"));
});

test("image prompt story size uses 9:16 and thumbnail 16:9", () => {
  const story = buildImagePrompt({
    type: "GRAPHIC_INSTAGRAM_STORY",
    brief: "story graphic",
  });
  assert.ok(story.includes("Aspect ratio 9:16"));
  const thumbnail = buildImagePrompt({
    type: "GRAPHIC_YOUTUBE_THUMBNAIL",
    brief: "thumbnail",
  });
  assert.ok(thumbnail.includes("Aspect ratio 16:9"));
});

// ─── buildRenderPrompt — the concise, model-facing scene directive ──────────

test("render prompt is short and free of strategy/brand context sections", () => {
  const prompt = buildRenderPrompt({
    type: "PHOTO_LIFESTYLE_SHOT",
    instructions: "morning coffee on a wooden table",
    brain: { businessName: "Golden Bean Roastery" },
    strategy: { objective: { statement: "Sell 300 bags a month" } },
  });
  assert.ok(!prompt.includes("BUSINESS CONTEXT"));
  assert.ok(!prompt.includes("MARKETING STRATEGY"));
  assert.ok(!prompt.includes("BRAND GUIDELINES"));
  assert.ok(prompt.length < 600);
});

test("render prompt for a photo keeps the product-fidelity rule and scene instructions", () => {
  const prompt = buildRenderPrompt({
    type: "PHOTO_STUDIO_SHOT",
    instructions: "place the bottle on a dark stone podium",
    productName: "Golden Hour Espresso Blend",
  });
  assert.ok(prompt.includes("THE PRODUCT MUST STAY IDENTICAL"));
  assert.ok(prompt.includes("place the bottle on a dark stone podium"));
  assert.ok(prompt.includes('image of "Golden Hour Espresso Blend"'));
});

test("render prompt for a graphic uses the brief and product anchor", () => {
  const prompt = buildRenderPrompt({
    type: "GRAPHIC_INSTAGRAM_POST",
    brief: "launch teaser for the new cans",
    productName: "Cold Brew Cans (4-pack)",
  });
  assert.ok(prompt.includes("Generate a Instagram Post image"));
  assert.ok(prompt.includes("Scene: launch teaser for the new cans"));
  assert.ok(prompt.includes("Cold Brew Cans (4-pack)"));
  assert.ok(!prompt.includes("THE PRODUCT MUST STAY IDENTICAL"));
});

test("graphic render prompt never auto-injects a brain product when unnamed", () => {
  const prompt = buildRenderPrompt({
    type: "GRAPHIC_INSTAGRAM_POST",
    brief: "bold NEW DROP teaser",
    products: [{ name: "Cold Brew Cans (4-pack)" }],
  });
  assert.ok(!prompt.includes("Cold Brew Cans"));
  assert.ok(prompt.includes("Generate a Instagram Post image."));
});

test("photo render prompt falls back to the brain's first product when unnamed", () => {
  const prompt = buildRenderPrompt({
    type: "PHOTO_STUDIO_SHOT",
    products: [{ name: "Golden Hour Espresso Blend" }],
  });
  assert.ok(prompt.includes('image of "Golden Hour Espresso Blend"'));
});

test("render prompt falls back to type guidance when no brief or instructions", () => {
  const prompt = buildRenderPrompt({ type: "PHOTO_STUDIO_SHOT" });
  assert.ok(prompt.includes("THE PRODUCT MUST STAY IDENTICAL"));
  assert.ok(prompt.includes("Scene:"));
});

test("render prompt blends a short style hint from the brand book", () => {
  const prompt = buildRenderPrompt({
    type: "GRAPHIC_INSTAGRAM_POST",
    brief: "summer drop",
    brandBook: { visualDirection: "clean, sunlit, editorial lifestyle" },
  });
  assert.ok(prompt.includes("Style: clean, sunlit, editorial lifestyle"));
});

test("video prompt contains duration, format label and guidance", () => {
  const prompt = buildVideoPrompt({
    type: "TALKING_HEAD",
    format: "SHORT",
    brief: "why the wallet is slimmer",
  });
  assert.ok(prompt.includes("Generate ONE"));
  assert.ok(prompt.includes("video"));
  assert.ok(prompt.includes(`(${8}s, 9:16)`));
  assert.ok(prompt.includes(FORMAT_LABELS.SHORT));
  assert.ok(prompt.includes("single presenter speaking to camera"));
  assert.ok(prompt.includes("why the wallet is slimmer"));
});

test("long video prompt uses 30s and 16:9", () => {
  const prompt = buildVideoPrompt({
    type: "EDUCATIONAL",
    format: "LONG",
    brief: "teach the three wallet rules",
  });
  assert.ok(prompt.includes(`(${30}s, 16:9)`));
  assert.ok(prompt.includes(FORMAT_LABELS.LONG));
});

test("video prompt includes the brand guidelines section and sanitized brief", () => {
  const prompt = buildVideoPrompt({
    type: "UGC",
    format: "SHORT",
    brief: "creator style\u0000wallet unboxing",
    brandBook: BRAND_BOOK,
    productName: "Slim Wallet Pro",
  });
  assert.ok(
    prompt.includes("=== BRAND GUIDELINES (every video follows this) ==="),
  );
  assert.ok(prompt.includes("creator style wallet unboxing"));
  assert.ok(prompt.includes("Product/service in focus: Slim Wallet Pro"));
});

test("video prompt uses the type label, not the raw enum token", () => {
  const prompt = buildVideoPrompt({
    type: "PRODUCT_DEMO",
    format: "LONG",
    brief: "show the wallet in use",
  });
  assert.ok(prompt.includes(VIDEO_TYPE_LABELS.PRODUCT_DEMO));
});
