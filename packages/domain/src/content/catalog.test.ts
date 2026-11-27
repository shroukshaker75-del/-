import test from "node:test";
import assert from "node:assert/strict";
import {
  ASSET_TONES,
  ASSET_TYPES,
  AssetToneSchema,
  AssetTypeSchema,
  FACTORY_PRESET_TYPES,
  TONE_LABELS,
  TYPE_LABELS,
  TYPE_GUIDANCE,
  TONE_GUIDANCE,
} from "./catalog";

// ─── catalog.test.ts — enum sizes, preset validity, label completeness ──────

test("ASSET_TYPES has exactly 27 types and the enum matches", () => {
  assert.equal(ASSET_TYPES.length, 27);
  assert.equal(new Set(ASSET_TYPES).size, 27, "no duplicate types");
  assert.equal(AssetTypeSchema.options.length, 27);
  assert.deepEqual([...AssetTypeSchema.options], [...ASSET_TYPES]);
});

test("ASSET_TONES has exactly 8 tones and the enum matches", () => {
  assert.equal(ASSET_TONES.length, 8);
  assert.equal(new Set(ASSET_TONES).size, 8, "no duplicate tones");
  assert.equal(AssetToneSchema.options.length, 8);
  assert.deepEqual([...AssetToneSchema.options], [...ASSET_TONES]);
});

test("FACTORY_PRESET_TYPES has 10 types, all valid catalog types", () => {
  assert.equal(FACTORY_PRESET_TYPES.length, 10);
  assert.equal(new Set(FACTORY_PRESET_TYPES).size, 10, "no duplicate preset types");
  for (const type of FACTORY_PRESET_TYPES) {
    assert.ok(
      (ASSET_TYPES as readonly string[]).includes(type),
      `preset type ${type} must be a catalog type`,
    );
  }
});

test("TYPE_LABELS covers every type exactly", () => {
  assert.equal(Object.keys(TYPE_LABELS).length, 27);
  for (const type of ASSET_TYPES) {
    assert.ok(TYPE_LABELS[type], `missing label for ${type}`);
    assert.ok(TYPE_LABELS[type].length > 0);
  }
});

test("TONE_LABELS covers every tone exactly", () => {
  assert.equal(Object.keys(TONE_LABELS).length, 8);
  for (const tone of ASSET_TONES) {
    assert.ok(TONE_LABELS[tone], `missing label for ${tone}`);
    assert.ok(TONE_LABELS[tone].length > 0);
  }
});

test("TYPE_GUIDANCE and TONE_GUIDANCE cover every catalog entry", () => {
  assert.equal(Object.keys(TYPE_GUIDANCE).length, 27);
  assert.equal(Object.keys(TONE_GUIDANCE).length, 8);
  for (const type of ASSET_TYPES) {
    assert.ok(TYPE_GUIDANCE[type]?.length > 0, `missing guidance for ${type}`);
  }
  for (const tone of ASSET_TONES) {
    assert.ok(TONE_GUIDANCE[tone]?.length > 0, `missing guidance for ${tone}`);
  }
});

test("enums accept catalog values and reject outsiders", () => {
  assert.equal(AssetTypeSchema.safeParse("TIKTOK_SCRIPT").success, true);
  assert.equal(AssetTypeSchema.safeParse("SONNET").success, false);
  assert.equal(AssetToneSchema.safeParse("GEN_Z").success, true);
  assert.equal(AssetToneSchema.safeParse("SARCASTIC").success, false);
});
