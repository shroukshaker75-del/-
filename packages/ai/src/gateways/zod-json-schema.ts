import { z } from "zod";

/**
 * Zod (v3) → Gemini `responseSchema` conversion.
 *
 * Why this exists: asking a model for JSON and hoping it matches the schema is
 * not a contract. Measured on this repo's own landing-copy schemas, an
 * unconstrained `responseMimeType: "application/json"` request degenerated into
 * runaway repetition (0/5 usable responses — the model looped a phrase until it
 * hit the token ceiling, producing unterminated JSON). The identical request
 * with a `responseSchema` came back 5/5 with every array count correct.
 *
 * So the schema the code already validates against must also be the schema the
 * model is shown. Two properties do the heavy lifting:
 *   - `maxItems` stops a model from writing twelve reviews into a three-card row.
 *   - `minItems` stops it from writing one.
 *
 * Gemini speaks the OpenAPI 3.0 subset: no `$ref`/`definitions`, no `default`,
 * no `const`, no `additionalProperties`, no unions. Everything is inlined and
 * unknown keywords are stripped, because the API rejects the whole request when
 * it sees a keyword it does not implement.
 */

export type JsonSchema = Record<string, unknown>;

/** Keywords Gemini does not implement. Stripped wherever they appear. */
const UNSUPPORTED_KEYWORDS = new Set([
  "$schema",
  "$id",
  "$ref",
  "$comment",
  "definitions",
  "title",
  "description",
  "default",
  "const",
  "examples",
  "additionalProperties",
  "patternProperties",
  "propertyNames",
  "dependencies",
  "allOf",
  "anyOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "pattern",
  "format",
  "uniqueItems",
  "contentEncoding",
  "contentMediaType",
]);

/** Guards against self-referential schemas and pathological nesting. */
const MAX_DEPTH = 24;

/**
 * Keywords that refine a shape rather than define it: the types, property
 * names and `required` list are what make a response parseable, while these
 * only bound how much a model may write.
 */
const BOUND_KEYWORDS = new Set([
  "maxLength",
  "minLength",
  "maxItems",
  "minItems",
  "maximum",
  "minimum",
]);

/**
 * Budget for those bounds, scored as the sum of the depth each one sits at.
 *
 * Gemini rejects an over-budget `responseSchema` with a bare "Request contains
 * an invalid argument" — no field path — so the only way to stay out of it is
 * not to send one. The limit is on how much the bounds cost once nesting is
 * counted, not on schema size: a flat 90-property schema carrying 90 `maxLength`
 * bounds is accepted, while InterviewFactsSchema (44 nodes, 2250 bytes) is
 * rejected until its bounds go. Measured envelope, summed over depth:
 * accepted at 90 and below, rejected at 124 and above. 100 sits between them
 * with margin on both sides.
 */
const MAX_BOUND_DEPTH_SCORE = 100;

function boundDepthScore(node: JsonSchema | unknown, depth = 0): number {
  if (!node || typeof node !== "object") return 0;
  const current = node as JsonSchema;
  let score = 0;
  for (const key of Object.keys(current)) {
    if (BOUND_KEYWORDS.has(key)) score += depth;
    if (key === "properties" && current.properties && typeof current.properties === "object") {
      for (const child of Object.values(current.properties as JsonSchema)) {
        score += boundDepthScore(child, depth + 1);
      }
    } else if (key === "items") {
      score += boundDepthScore(current.items, depth + 1);
    }
  }
  return score;
}

/** Drops the bounds, keeping the shape, so an over-budget schema still goes. */
function dropBounds(node: JsonSchema): JsonSchema {
  if (!node || typeof node !== "object") return node;
  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(node)) {
    if (BOUND_KEYWORDS.has(key)) continue;
    if (key === "properties" && value && typeof value === "object") {
      out[key] = Object.fromEntries(
        Object.entries(value as JsonSchema).map(([k, v]) => [k, dropBounds(v as JsonSchema)]),
      );
    } else if (key === "items") {
      out[key] = dropBounds(value as JsonSchema);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function stripUnsupported(node: JsonSchema): JsonSchema {
  const out: JsonSchema = {};
  // `type` first: Gemini is order-sensitive for the type/enum pair.
  if (node.type !== undefined) out.type = node.type;
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" || UNSUPPORTED_KEYWORDS.has(key)) continue;
    out[key] = value;
  }
  return out;
}

function checkValue(check: unknown): number | undefined {
  const c = check as { kind?: string; value?: number };
  return typeof c?.value === "number" ? c.value : undefined;
}

function convertString(def: z.ZodStringDef): JsonSchema {
  const node: JsonSchema = { type: "string" };
  for (const check of def.checks ?? []) {
    const value = checkValue(check);
    if (value === undefined) continue;
    if (check.kind === "max") node.maxLength = value;
    else if (check.kind === "min") node.minLength = value;
  }
  return node;
}

function convertNumber(def: z.ZodNumberDef): JsonSchema {
  const node: JsonSchema = { type: "number" };
  for (const check of def.checks ?? []) {
    const value = checkValue(check);
    if (value === undefined) continue;
    if (check.kind === "max") node.maximum = value;
    else if (check.kind === "min") node.minimum = value;
    else if (check.kind === "int") node.type = "integer";
  }
  return node;
}

function lengthOf(bound: { value?: number } | null | undefined): number | undefined {
  return typeof bound?.value === "number" ? bound.value : undefined;
}

function convertArray(def: z.ZodArrayDef, depth: number, inArrayItems: boolean): JsonSchema {
  const node: JsonSchema = { type: "array" };
  // An array that lives inside another array's `items` must not carry a count
  // bound. Gemini rejects the whole request with a bare "invalid argument" when
  // it sees one — no field path, no hint. Measured on this repo's own
  // InterviewFactsSchema: `competitors[].strengths` with `maxItems` was the only
  // difference between a request that answered and one that 400'd, and the
  // failure followed the keyword, not the schema size (a 3622-byte flat schema
  // with 90 properties passed).
  if (!inArrayItems) {
    const min = lengthOf(def.minLength);
    const max = lengthOf(def.maxLength);
    const exact = lengthOf(def.exactLength);
    if (exact !== undefined) {
      node.minItems = exact;
      node.maxItems = exact;
    } else {
      if (min !== undefined) node.minItems = min;
      if (max !== undefined) node.maxItems = max;
    }
  }
  node.items = convert(def.type, depth + 1, false, true) ?? {};
  return node;
}

function convertObject(
  def: z.ZodObjectDef<z.ZodRawShape>,
  depth: number,
  optional: boolean,
  inArrayItems: boolean,
): JsonSchema {
  const shape = def.shape();
  const properties: JsonSchema = {};
  const required: string[] = [];
  for (const [key, value] of Object.entries(shape)) {
    const child = value as z.ZodTypeAny;
    // `.default()` makes a key omissible, so it must not be demanded back.
    if (!optional && !child.isOptional()) required.push(key);
    // Being inside an array's `items` is contagious: an object reached that way
    // can still hold an array, and that array is equally affected.
    properties[key] = convert(child, depth + 1, child.isOptional(), inArrayItems) ?? {};
  }
  const node: JsonSchema = { type: "object", properties };
  if (required.length > 0) node.required = required;
  return node;
}

/**
 * Converts a Zod schema into a Gemini-compatible `responseSchema`.
 *
 * Returns `undefined` for anything that cannot be expressed, so the caller can
 * fall back to the unconstrained request rather than sending a schema the API
 * would reject outright.
 */
export function zodToResponseSchema(schema: unknown): JsonSchema | undefined {
  if (!schema || typeof schema !== "object") return undefined;
  try {
    const node = convert(schema as z.ZodTypeAny, 0, false, false);
    if (!node) return undefined;
    const stripped = stripUnsupported(node);
    // Over budget, the API answers a 400 with no field path, so the bounds go
    // and the shape stays. Zod still enforces every bound on the way back in.
    return boundDepthScore(stripped) > MAX_BOUND_DEPTH_SCORE ? dropBounds(stripped) : stripped;
  } catch {
    // A schema we cannot read is not a reason to fail the call: the caller
    // still validates the response client-side against the same Zod schema.
    return undefined;
  }
}

function convert(
  schema: z.ZodTypeAny,
  depth: number,
  optional: boolean,
  inArrayItems: boolean,
): JsonSchema | undefined {
  if (depth > MAX_DEPTH) return {};
  const def = schema?._def as { typeName?: string } | undefined;
  if (!def?.typeName) return undefined;

  switch (def.typeName) {
    case z.ZodFirstPartyTypeKind.ZodString:
      return convertString(def as unknown as z.ZodStringDef);
    case z.ZodFirstPartyTypeKind.ZodNumber:
      return convertNumber(def as unknown as z.ZodNumberDef);
    case z.ZodFirstPartyTypeKind.ZodBoolean:
      return { type: "boolean" };
    case z.ZodFirstPartyTypeKind.ZodNull:
      return { type: "null" };
    case z.ZodFirstPartyTypeKind.ZodLiteral: {
      const value = (def as unknown as z.ZodLiteralDef).value;
      return { type: typeof value === "number" ? "number" : "string", enum: [value] };
    }
    case z.ZodFirstPartyTypeKind.ZodEnum:
      return { type: "string", enum: [...(def as unknown as z.ZodEnumDef).values] };
    case z.ZodFirstPartyTypeKind.ZodArray:
      return convertArray(def as unknown as z.ZodArrayDef, depth, inArrayItems);
    case z.ZodFirstPartyTypeKind.ZodObject:
      return convertObject(def as unknown as z.ZodObjectDef<z.ZodRawShape>, depth, optional, inArrayItems);
    case z.ZodFirstPartyTypeKind.ZodDefault:
      return convert((def as unknown as z.ZodDefaultDef).innerType, depth, true, inArrayItems);
    case z.ZodFirstPartyTypeKind.ZodOptional:
    case z.ZodFirstPartyTypeKind.ZodNullable:
      return convert((def as unknown as z.ZodOptionalDef).innerType, depth, true, inArrayItems);
    case z.ZodFirstPartyTypeKind.ZodUnion: {
      // Gemini has no union type. Prefer a concrete member over an empty schema
      // so the model still gets a shape to aim at.
      const options = [
        ...(((def as unknown as z.ZodUnionDef).options ?? []) as unknown as z.ZodTypeAny[]),
      ];
      for (const option of options) {
        if (option?._def?.typeName === z.ZodFirstPartyTypeKind.ZodNull) continue;
        const node = convert(option, depth, optional, inArrayItems);
        if (node) return node;
      }
      return {};
    }
    case z.ZodFirstPartyTypeKind.ZodRecord:
      return { type: "object" };
    case z.ZodFirstPartyTypeKind.ZodEffects: {
      const inner = (def as unknown as z.ZodEffectsDef).schema;
      // A transform's output type is unknowable from the input schema, so the
      // honest answer is "anything"; a refine keeps the inner shape.
      return (def as unknown as z.ZodEffectsDef).effect?.type === "transform"
        ? {}
        : convert(inner, depth, optional, inArrayItems);
    }
    case z.ZodFirstPartyTypeKind.ZodAny:
    case z.ZodFirstPartyTypeKind.ZodUnknown:
      return {};
    default:
      return undefined;
  }
}
