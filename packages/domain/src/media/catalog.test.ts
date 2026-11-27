import test from "node:test";
import assert from "node:assert/strict";
import {
  FORMAT_LABELS,
  IMAGE_TYPES,
  IMAGE_TYPE_GUIDANCE,
  IMAGE_TYPE_LABELS,
  IMAGE_TYPE_SIZES,
  ImageTypeSchema,
  REQUIRES_SOURCE,
  VIDEO_FORMAT_RULES,
  VIDEO_FORMATS,
  VIDEO_TYPES,
  VIDEO_TYPE_GUIDANCE,
  VIDEO_TYPE_LABELS,
  VideoFormatSchema,
  VideoTypeSchema,
} from "./catalog";

// ─── catalog.test.ts — enum sizes, labels/guidance completeness, source flags ─

test("IMAGE_TYPES has exactly 15 types and the enum matches", () => {
  assert.equal(IMAGE_TYPES.length, 15);
  assert.equal(new Set(IMAGE_TYPES).size, 15, "no duplicate image types");
  assert.equal(ImageTypeSchema.options.length, 15);
  assert.deepEqual([...ImageTypeSchema.options], [...IMAGE_TYPES]);
});

test("VIDEO_TYPES has exactly 11 types and the enum matches", () => {
  assert.equal(VIDEO_TYPES.length, 11);
  assert.equal(new Set(VIDEO_TYPES).size, 11, "no duplicate video types");
  assert.equal(VideoTypeSchema.options.length, 11);
  assert.deepEqual([...VideoTypeSchema.options], [...VIDEO_TYPES]);
});

test("VIDEO_FORMATS has exactly 2 formats and the enum matches", () => {
  assert.equal(VIDEO_FORMATS.length, 2);
  assert.deepEqual([...VideoFormatSchema.options], [...VIDEO_FORMATS]);
});

test("IMAGE_TYPE_LABELS covers every image type exactly", () => {
  assert.equal(Object.keys(IMAGE_TYPE_LABELS).length, 15);
  for (const type of IMAGE_TYPES) {
    assert.ok(IMAGE_TYPE_LABELS[type], `missing label for ${type}`);
    assert.ok(IMAGE_TYPE_LABELS[type].length > 0);
  }
});

test("VIDEO_TYPE_LABELS covers every video type exactly", () => {
  assert.equal(Object.keys(VIDEO_TYPE_LABELS).length, 11);
  for (const type of VIDEO_TYPES) {
    assert.ok(VIDEO_TYPE_LABELS[type], `missing label for ${type}`);
    assert.ok(VIDEO_TYPE_LABELS[type].length > 0);
  }
});

test("FORMAT_LABELS covers every format exactly", () => {
  assert.equal(Object.keys(FORMAT_LABELS).length, 2);
  for (const format of VIDEO_FORMATS) {
    assert.ok(FORMAT_LABELS[format], `missing label for ${format}`);
  }
});

test("IMAGE_TYPE_GUIDANCE and VIDEO_TYPE_GUIDANCE cover every type", () => {
  assert.equal(Object.keys(IMAGE_TYPE_GUIDANCE).length, 15);
  assert.equal(Object.keys(VIDEO_TYPE_GUIDANCE).length, 11);
  for (const type of IMAGE_TYPES) {
    assert.ok(IMAGE_TYPE_GUIDANCE[type]?.length > 0, `missing guidance for ${type}`);
  }
  for (const type of VIDEO_TYPES) {
    assert.ok(VIDEO_TYPE_GUIDANCE[type]?.length > 0, `missing guidance for ${type}`);
  }
});

test("IMAGE_TYPE_SIZES covers every image type with aspect + size", () => {
  assert.equal(Object.keys(IMAGE_TYPE_SIZES).length, 15);
  for (const type of IMAGE_TYPES) {
    const size = IMAGE_TYPE_SIZES[type];
    assert.ok(size, `missing size for ${type}`);
    assert.match(size.aspectRatio, /^\d+:\d+$/);
    assert.match(size.size, /^\d+x\d+$/);
  }
});

test("REQUIRES_SOURCE: all 8 photo types true, all 7 graphic types false", () => {
  assert.equal(Object.keys(REQUIRES_SOURCE).length, 15);
  const photoTypes = IMAGE_TYPES.filter((t) => t.startsWith("PHOTO_"));
  const graphicTypes = IMAGE_TYPES.filter((t) => t.startsWith("GRAPHIC_"));
  assert.equal(photoTypes.length, 8);
  assert.equal(graphicTypes.length, 7);
  for (const type of photoTypes) {
    assert.equal(REQUIRES_SOURCE[type], true, `${type} should require a source image`);
  }
  for (const type of graphicTypes) {
    assert.equal(REQUIRES_SOURCE[type], false, `${type} should not require a source image`);
  }
});

test("VIDEO_FORMAT_RULES: SHORT 9:16/8s, LONG 16:9/30s", () => {
  assert.deepEqual(VIDEO_FORMAT_RULES.SHORT, { aspectRatio: "9:16", durationSeconds: 8 });
  assert.deepEqual(VIDEO_FORMAT_RULES.LONG, { aspectRatio: "16:9", durationSeconds: 30 });
});

test("enums accept catalog values and reject outsiders", () => {
  assert.equal(ImageTypeSchema.safeParse("PHOTO_STUDIO_SHOT").success, true);
  assert.equal(ImageTypeSchema.safeParse("SONNET").success, false);
  assert.equal(VideoTypeSchema.safeParse("PRODUCT_DEMO").success, true);
  assert.equal(VideoTypeSchema.safeParse("SONNET").success, false);
  assert.equal(VideoFormatSchema.safeParse("SHORT").success, true);
  assert.equal(VideoFormatSchema.safeParse("IMAX").success, false);
});
