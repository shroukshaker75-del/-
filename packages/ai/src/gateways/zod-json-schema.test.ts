import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { zodToResponseSchema } from "./zod-json-schema";

// The converter exists because an unconstrained JSON request let a model
// degenerate into repetition until it blew the token ceiling. These tests pin
// the two bounds that stop that, and the OpenAPI-subset rules Gemini enforces.

test("converts objects with nested properties and required keys", () => {
  const schema = z.object({
    headline: z.string(),
    count: z.number(),
  });
  assert.deepEqual(zodToResponseSchema(schema), {
    type: "object",
    properties: { headline: { type: "string" }, count: { type: "number" } },
    required: ["headline", "count"],
  });
});

test("derives array bounds from min/max, which is what stops runaway output", () => {
  const schema = z.object({ reviews: z.array(z.object({ quote: z.string() })).min(2).max(3) });
  const node = zodToResponseSchema(schema) as SchemaNode;
  const reviews = node.properties.reviews;
  assert.equal(reviews.type, "array");
  assert.equal(reviews.minItems, 2);
  assert.equal(reviews.maxItems, 3);
  assert.equal(reviews.items.type, "object");
  assert.deepEqual(reviews.items.required, ["quote"]);
});

test("a max-only array is still capped", () => {
  const node = zodToResponseSchema(z.array(z.string()).max(4)) as SchemaNode;
  assert.equal(node.maxItems, 4);
  assert.equal(node.minItems, undefined);
});

test("string and number checks become length and range bounds", () => {
  const schema = z.object({
    copy: z.string().trim().max(400),
    rating: z.number().min(1).max(5),
  });
  const props = (zodToResponseSchema(schema) as SchemaNode).properties;
  assert.equal(props.copy.maxLength, 400);
  assert.equal(props.rating.minimum, 1);
  assert.equal(props.rating.maximum, 5);
});

test("a defaulted key is not demanded back from the model", () => {
  const schema = z.object({
    headline: z.string().default(""),
    perks: z.array(z.string()).max(5).default([]),
  });
  const node = zodToResponseSchema(schema) as SchemaNode;
  // Gemini rejects a request that lists a defaulted key as required: the model
  // would be told to always send it, and Zod would not care either way.
  assert.equal(node.required, undefined);
  assert.equal(node.properties.headline.type, "string");
  assert.equal(node.properties.perks.maxItems, 5);
});

test("only optional keys leave `required`; a nullable key is still required", () => {
  const schema = z.object({ a: z.string().optional(), b: z.string().nullable(), c: z.string() });
  const node = zodToResponseSchema(schema) as SchemaNode;
  // `.nullable()` means "the key must be there and may be null", which is a
  // stronger demand than `.optional()`. Demanding it is correct.
  assert.deepEqual(node.required, ["b", "c"]);
  assert.equal(node.properties.a.type, "string");
  assert.equal(node.properties.b.type, "string");
});

test("enums and literals collapse to a string enum", () => {
  const schema = z.object({ goal: z.enum(["lead", "purchase"]), kind: z.literal("x") });
  const props = (zodToResponseSchema(schema) as SchemaNode).properties;
  assert.deepEqual(props.goal, { type: "string", enum: ["lead", "purchase"] });
  assert.deepEqual(props.kind, { type: "string", enum: ["x"] });
});

test("never emits keywords Gemini does not implement", () => {
  const schema = z.object({
    copy: z.string().max(10).default("x"),
    list: z.array(z.string()).max(2).default([]),
    nested: z.object({ deep: z.string() }).optional(),
  });
  const json = JSON.stringify(zodToResponseSchema(schema));
  for (const banned of [
    "$schema",
    "$ref",
    "definitions",
    "default",
    "additionalProperties",
    "allOf",
    "anyOf",
  ]) {
    assert.equal(json.includes(`"${banned}"`), false, `must not emit ${banned}`);
  }
});

test("keeps `type` as the first key so the enum/type pair stays ordered", () => {
  const node = zodToResponseSchema(z.enum(["a", "b"])) as SchemaNode;
  assert.deepEqual(Object.keys(node), ["type", "enum"]);
});

test("picks a concrete union member instead of an empty schema", () => {
  const node = zodToResponseSchema(z.union([z.string(), z.number()])) as SchemaNode;
  assert.equal(node.type, "string");
});

test("returns undefined for a non-schema so the caller can degrade", () => {
  assert.equal(zodToResponseSchema(undefined), undefined);
  assert.equal(zodToResponseSchema(null), undefined);
  assert.equal(zodToResponseSchema("nope"), undefined);
});

test("survives a self-referential schema instead of hanging", () => {
  type Node = { label: string; child?: Node };
  const node: Node = { label: "a" };
  node.child = node;
  const lazy: z.ZodType<Node> = z.lazy(() => z.object({ label: z.string(), child: lazy.optional() }));
  assert.doesNotThrow(() => zodToResponseSchema(lazy));
});

test("an array nested in an array's items carries no count bound", () => {
  // Gemini rejects the whole request when the inner array declares `maxItems`,
  // with a bare "invalid argument" that names no field. Found by bisecting
  // InterviewFactsSchema: this shape was the only difference between a request
  // that answered and one that 400'd.
  const schema = z.object({
    competitors: z
      .array(
        z.object({
          name: z.string(),
          strengths: z.array(z.string()).max(30),
        }),
      )
      .max(20),
  });
  const node = zodToResponseSchema(schema) as SchemaNode;
  const items = node.properties.competitors.items;
  // The outer array keeps its bound: it is not nested in another array.
  assert.equal(node.properties.competitors.maxItems, 20);
  assert.equal(items.properties.strengths.maxItems, undefined);
  assert.equal(items.properties.strengths.type, "array");
  // The element type is still declared, so the shape survives the drop.
  assert.equal(items.properties.strengths.items.type, "string");
});

test("the nested rule reaches through an object inside the array", () => {
  const schema = z.object({
    rows: z.array(z.object({ detail: z.object({ tags: z.array(z.string()).max(4) }) })),
  });
  const node = zodToResponseSchema(schema) as SchemaNode;
  const tags = node.properties.rows.items.properties.detail.properties.tags;
  assert.equal(tags.type, "array");
  assert.equal(tags.maxItems, undefined);
});

test("bounds inside a plain nested object are kept", () => {
  // Only arrays inside an array's `items` are affected; an array under an
  // object property is an ordinary place for a bound.
  const schema = z.object({ audience: z.object({ problems: z.array(z.string()).max(50) }) });
  const node = zodToResponseSchema(schema) as SchemaNode;
  assert.equal(node.properties.audience.properties.problems.maxItems, 50);
});

test("drops bounds once the schema is over budget, keeping the shape", () => {
  // A schema deep and broad enough to exceed Gemini's bound budget used to be
  // rejected outright. The shape is what makes a response parseable, so that
  // is what survives; Zod still enforces the bounds on the way back in.
  const wide = z.object(
    Object.fromEntries(
      Array.from({ length: 24 }, (_, i) => [
        `field${i}`,
        z.object({
          label: z.string().max(200).min(1),
          detail: z.string().max(500),
          entries: z.array(z.string().max(300)).max(40),
        }),
      ]),
    ) as Record<string, z.ZodTypeAny>,
  );
  const node = zodToResponseSchema(wide) as SchemaNode;
  const first = node.properties.field0;
  assert.equal(first.type, "object");
  assert.equal(first.properties.entries.type, "array");
  assert.equal(first.properties.entries.items.type, "string");
  assert.equal(first.properties.label.maxLength, undefined);
  assert.equal(first.properties.entries.maxItems, undefined);
});

test("a small schema keeps every bound", () => {
  const schema = z.object({
    headline: z.string().max(80),
    cards: z.array(z.object({ title: z.string().max(40) })).max(3),
  });
  const node = zodToResponseSchema(schema) as SchemaNode;
  assert.equal(node.properties.headline.maxLength, 80);
  assert.equal(node.properties.cards.maxItems, 3);
});

type SchemaNode = { properties: Record<string, SchemaNode>; items: SchemaNode; type: string; required: string[]; enum: unknown[]; [key: string]: unknown };
