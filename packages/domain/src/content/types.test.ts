import test from "node:test";
import assert from "node:assert/strict";
import {
  ASSET_TYPES,
  type AssetType,
} from "./catalog";
import {
  ContentAssetCoreSchema,
  ContentEvidenceSchema,
  ContentFactoryRequestSchema,
  ContentRequestSchema,
  makeContentAssetOutputSchema,
  makeContentFactoryOutputSchema,
  type ContentAssetCore,
} from "./types";

// ─── types.test.ts — core schema bounds + per-request refinements ────────────

const PILLARS = ["Education", "Product", "Social Proof"];

function validAsset(type: AssetType = "TIKTOK_SCRIPT"): ContentAssetCore {
  return {
    type,
    tone: "GEN_Z",
    hook: "This wallet slims your pocket, not your style",
    body: "A 15-45s spoken script with scene beats, on-screen text cues and a CTA in the caption space.",
    why: "Serves the Product pillar: persona pain of bulky wallets meets the slim leather design.",
    pillar: "Product",
    meta: { subject: "Slim it down" },
  };
}

// ─── Core schema ─────────────────────────────────────────────────────────────

test("valid core asset parses", () => {
  const result = ContentAssetCoreSchema.safeParse(validAsset());
  assert.equal(result.success, true);
});

test("core asset without meta parses (meta is optional)", () => {
  const asset = validAsset();
  delete asset.meta;
  const result = ContentAssetCoreSchema.safeParse(asset);
  assert.equal(result.success, true);
});

test("hook of 121 chars fails, 120 passes", () => {
  const base = validAsset();
  const long = { ...base, hook: "a".repeat(121) };
  const exact = { ...base, hook: "a".repeat(120) };
  assert.equal(ContentAssetCoreSchema.safeParse(long).success, false);
  assert.equal(ContentAssetCoreSchema.safeParse(exact).success, true);
});

test("body of 9 chars and 4001 chars fail", () => {
  const base = validAsset();
  const short = { ...base, body: "a".repeat(9) };
  const long = { ...base, body: "a".repeat(4001) };
  assert.equal(ContentAssetCoreSchema.safeParse(short).success, false);
  assert.equal(ContentAssetCoreSchema.safeParse(long).success, false);
});

test("why of 801 chars fails and 800 passes", () => {
  const base = validAsset();
  assert.equal(ContentAssetCoreSchema.safeParse({ ...base, why: "a".repeat(800) }).success, true);
  assert.equal(ContentAssetCoreSchema.safeParse({ ...base, why: "a".repeat(801) }).success, false);
});

test("invalid type and tone fail core schema", () => {
  const badType = { ...validAsset(), type: "SONNET" };
  const badTone = { ...validAsset(), tone: "SARCASTIC" };
  assert.equal(ContentAssetCoreSchema.safeParse(badType).success, false);
  assert.equal(ContentAssetCoreSchema.safeParse(badTone).success, false);
});

// ─── Single-asset output schema (pillar membership + requested type/tone) ────

const REQUEST: { type: AssetType; tone: string } = { type: "TIKTOK_SCRIPT", tone: "GEN_Z" };

test("asset with pillar outside the strategy pillars fails", () => {
  const schema = makeContentAssetOutputSchema({ pillars: PILLARS, ...REQUEST });
  const asset = validAsset();
  asset.pillar = "Vibes";
  const result = schema.safeParse({ asset });
  assert.equal(result.success, false);
});

test("asset with exact strategy pillar passes", () => {
  const schema = makeContentAssetOutputSchema({ pillars: PILLARS, ...REQUEST });
  const result = schema.safeParse({ asset: validAsset() });
  assert.equal(result.success, true);
});

test("asset whose type does not match the requested type fails", () => {
  const schema = makeContentAssetOutputSchema({ pillars: PILLARS, ...REQUEST });
  const asset = validAsset("EMAIL");
  const result = schema.safeParse({ asset });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(result.error.issues.some((issue) => issue.message.includes("EMAIL")));
  }
});

test("asset whose tone does not match the requested tone fails", () => {
  const schema = makeContentAssetOutputSchema({ pillars: PILLARS, ...REQUEST });
  const asset = { ...validAsset(), tone: "PROFESSIONAL" };
  const result = schema.safeParse({ asset });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some((issue) => issue.message.includes("PROFESSIONAL")),
    );
  }
});

test("asset matching the requested type and tone passes", () => {
  const schema = makeContentAssetOutputSchema({ pillars: PILLARS, ...REQUEST });
  const result = schema.safeParse({ asset: validAsset() });
  assert.equal(result.success, true);
});

// ─── Factory output schema (type set + pillar membership) ────────────────────

const REQUESTED: AssetType[] = ["TIKTOK_SCRIPT", "EMAIL", "AD_COPY"];

function validFactoryOutput(types: AssetType[]): { assets: ContentAssetCore[] } {
  return {
    assets: types.map((type) => {
      const asset = validAsset(type);
      delete asset.meta;
      return asset;
    }),
  };
}

function factorySchema(types: string[] = REQUESTED) {
  return makeContentFactoryOutputSchema({ pillars: PILLARS, requestedTypes: types });
}

test("valid multi-type factory set passes", () => {
  const result = factorySchema().safeParse(validFactoryOutput(REQUESTED));
  assert.equal(result.success, true);
});

test("missing requested type fails", () => {
  const result = factorySchema().safeParse(validFactoryOutput(REQUESTED.slice(1)));
  assert.equal(result.success, false);
});

test("duplicate type fails", () => {
  const assets = validFactoryOutput(REQUESTED).assets;
  const duplicated = [...assets, { ...assets[0] }];
  const result = factorySchema().safeParse({ assets: duplicated });
  assert.equal(result.success, false);
});

test("non-requested type fails", () => {
  const assets = validFactoryOutput(REQUESTED).assets;
  assets[2] = { ...assets[2], type: "SMS" };
  const result = factorySchema().safeParse({ assets });
  assert.equal(result.success, false);
});

test("per-asset pillar membership is enforced in factory output", () => {
  const assets = validFactoryOutput(REQUESTED).assets;
  assets[1] = { ...assets[1], pillar: "Made Up" };
  const result = factorySchema().safeParse({ assets });
  assert.equal(result.success, false);
});

// ─── Request schemas ──────────────────────────────────────────────────────────

test("valid single request parses; invalid type rejected", () => {
  const valid = ContentRequestSchema.safeParse({
    type: "TIKTOK_SCRIPT",
    tone: "GEN_Z",
    brief: "launch our new slim wallet",
  });
  assert.equal(valid.success, true);

  const invalid = ContentRequestSchema.safeParse({
    type: "SONNET",
    tone: "GEN_Z",
    brief: "launch our new slim wallet",
  });
  assert.equal(invalid.success, false);
});

test("factory request: 3-12 unique types required", () => {
  const valid = ContentFactoryRequestSchema.safeParse({
    brief: "New product launch for the slim leather wallet",
    assets: REQUESTED,
    tone: "PROFESSIONAL",
  });
  assert.equal(valid.success, true);

  const tooFew = ContentFactoryRequestSchema.safeParse({
    brief: "New product launch",
    assets: ["TIKTOK_SCRIPT", "EMAIL"],
    tone: "PROFESSIONAL",
  });
  assert.equal(tooFew.success, false);

  const duplicated = ContentFactoryRequestSchema.safeParse({
    brief: "New product launch",
    assets: ["TIKTOK_SCRIPT", "EMAIL", "EMAIL"],
    tone: "PROFESSIONAL",
  });
  assert.equal(duplicated.success, false);

  const tooMany = ContentFactoryRequestSchema.safeParse({
    brief: "New product launch",
    assets: ASSET_TYPES.slice(0, 13),
    tone: "PROFESSIONAL",
  });
  assert.equal(tooMany.success, false);
});

// ─── Evidence trail schema ───────────────────────────────────────────────────

test("valid evidence parses; invalid tone value rejected", () => {
  const valid = ContentEvidenceSchema.safeParse({
    strategyId: "strategy_1",
    personaIds: ["persona_1"],
    brandBookId: "book_1",
    tone: "GEN_Z",
    types: ["TIKTOK_SCRIPT"],
  });
  assert.equal(valid.success, true);

  const badTone = ContentEvidenceSchema.safeParse({
    strategyId: "strategy_1",
    personaIds: ["persona_1"],
    tone: "SARCASTIC",
    types: ["TIKTOK_SCRIPT"],
  });
  assert.equal(badTone.success, false);

  const badType = ContentEvidenceSchema.safeParse({
    strategyId: "strategy_1",
    personaIds: ["persona_1"],
    tone: "GEN_Z",
    types: ["SONNET"],
  });
  assert.equal(badType.success, false);
});
