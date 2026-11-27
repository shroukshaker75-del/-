import test from "node:test";
import assert from "node:assert/strict";
import {
  AutofillRequestSchema,
  AutofillResultSchema,
  autofillResponseSchema,
  pickAutofillFields,
} from "./autofill";

test("seeds may be omitted entirely", () => {
  const parsed = AutofillRequestSchema.safeParse({
    entity: "audience",
    fields: ["interests"],
  });
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.success ? parsed.data.seeds : null, {});
});

test("a request needs at least one field to fill", () => {
  assert.equal(
    AutofillRequestSchema.safeParse({ entity: "audience", fields: [] }).success,
    false,
  );
});

test("an unknown entity is rejected", () => {
  assert.equal(
    AutofillRequestSchema.safeParse({ entity: "invoice", fields: ["goals"] })
      .success,
    false,
  );
});

test("a result defaults to an empty value map", () => {
  const parsed = AutofillResultSchema.safeParse({});
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.success ? parsed.data.values : null, {});
});

test("only requested fields survive", () => {
  const picked = pickAutofillFields(
    { interests: "coffee", ageMin: 25, name: "invented" },
    ["interests"],
  );
  assert.deepEqual(picked, { interests: "coffee" });
});

test("an unanswered requested field comes back null, not missing", () => {
  const picked = pickAutofillFields(
    { interests: "coffee", incomeRange: null },
    ["interests", "incomeRange"],
  );
  assert.deepEqual(picked, { interests: "coffee", incomeRange: null });
});

test("arrays become comma-separated text the form can split", () => {
  const picked = pickAutofillFields(
    { problems: ["hard to measure", "hard to repeat"] },
    ["problems"],
  );
  assert.deepEqual(picked, {
    problems: "hard to measure, hard to repeat",
  });
});

test("whitespace-only and blank values are dropped", () => {
  const picked = pickAutofillFields(
    { goals: "   ", objections: "", buyingBehavior: "researches first" },
    ["goals", "objections", "buyingBehavior"],
  );
  assert.deepEqual(picked, { buyingBehavior: "researches first" });
});

test("field order follows the request, not the model", () => {
  const picked = pickAutofillFields(
    { goals: "grow", interests: "coffee", problems: "no time" },
    ["problems", "goals", "interests"],
  );
  assert.deepEqual(Object.keys(picked), ["problems", "goals", "interests"]);
});

test("the response schema allows a field to be omitted or refused", () => {
  const schema = autofillResponseSchema(["interests", "goals"]);
  assert.equal(
    schema.safeParse({ interests: "coffee", goals: null }).success,
    true,
  );
  assert.equal(schema.safeParse({}).success, true);
  // A nested object has no reading as the contents of a text input.
  assert.equal(schema.safeParse({ interests: { a: 1 } }).success, false);
});

test("a number or array from the model is accepted, not rejected", () => {
  // The gateway validates the model's JSON against this schema before the route
  // sees anything, so a number used to fail the whole run with
  // "expected string, received number" — the actual AUTOFILL_FAILED the audience
  // form hit on `ageMin`. `pickAutofillFields` is what folds these back to text.
  const schema = autofillResponseSchema(["ageMin", "interests"]);
  assert.equal(schema.safeParse({ ageMin: 25 }).success, true);
  assert.equal(schema.safeParse({ ageMin: 25.5 }).success, true);
  assert.equal(schema.safeParse({ interests: ["coffee", "tea"] }).success, true);

  const parsed = schema.safeParse({ ageMin: 25, interests: ["coffee"] });
  assert.deepEqual(
    pickAutofillFields(parsed.success ? parsed.data : {}, ["ageMin", "interests"]),
    { ageMin: "25", interests: "coffee" },
  );
});

test("the response schema declares the requested fields, not a bare record", () => {
  // Guards the real bug this replaced: `z.record(z.string(), ...)` serialises to
  // `{ type: "object" }` with no properties, which tells the provider it may
  // return no fields at all. The dynamic shape must keep them addressable.
  const shape = autofillResponseSchema(["interests", "goals"]).shape;
  assert.deepEqual(Object.keys(shape), ["interests", "goals", "notes"]);
});
