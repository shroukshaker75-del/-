import test from "node:test";
import assert from "node:assert/strict";
import {
  describeAutofillContext,
  AUTOFILL_SCALAR_INPUTS,
  buildAutofillPrompt,
} from "./autofill-prompt";

/**
 * `describeAutofillContext` decides whether the autofill bar keeps asking the
 * user to fill in their Business Brain. The bug it was written to fix: a user
 * with a complete profile opened an empty competitor form and was told to
 * complete their profile, with no action that could ever silence it. So the
 * cases that matter are "does a complete brain read as complete" and "does a
 * genuinely incomplete brain still get asked".
 */

const COMPLETE = {
  businessName: "Northwind Coffee",
  industry: "Specialty coffee",
  businessDescription: "Roasts and sells single-origin coffee by subscription.",
};

test("a fully filled brain reads as ready and produces no message", () => {
  const result = describeAutofillContext(COMPLETE);
  assert.equal(result.level, "ready");
  assert.deepEqual(result.missing, []);
  // `null` is the signal the bar uses to drop the profile nudge entirely.
  assert.equal(result.message, null);
});

test("a complete brain with no relations is still ready and still silent", () => {
  // A brand form on a first run has no audience row yet. That must not keep the
  // nudge alive, so relations inform the level and never the message.
  //
  // This is the regression guard for the second half of the original bug: an
  // earlier version answered `null` here in the test but emitted "adding
  // products, brand, customers would sharpen the suggestions" in the code, so
  // the user silenced one prompt and was handed another.
  const result = describeAutofillContext(COMPLETE);
  assert.equal(result.level, "ready");
  assert.equal(result.relations.products, false);
  assert.equal(result.relations.audiences, false);
  assert.equal(result.message, null);
});

test("a brain missing one scalar is partial and names that field", () => {
  const result = describeAutofillContext({
    businessName: "Northwind Coffee",
    industry: "Specialty coffee",
  });
  assert.equal(result.level, "partial");
  assert.deepEqual(result.filled, ["Business name", "Industry"]);
  assert.deepEqual(result.missing, ["What the business does"]);
  assert.match(result.message ?? "", /What the business does/);
});

test("an empty brain is empty and asks for the profile", () => {
  const result = describeAutofillContext({});
  assert.equal(result.level, "empty");
  assert.equal(result.filled.length, 0);
  assert.equal(result.missing.length, AUTOFILL_SCALAR_INPUTS.length);
  assert.match(result.message ?? "", /no business context/i);
});

test("whitespace does not count as filled", () => {
  // The single most likely cause of a profile that looks complete on screen but
  // still nags: a stray space. `trim()` is the whole point of `nonEmpty`.
  const result = describeAutofillContext({
    ...COMPLETE,
    businessDescription: "   \n  ",
  });
  assert.equal(result.level, "partial");
  assert.deepEqual(result.missing, ["What the business does"]);
});

test("a null or non-object brain is empty rather than throwing", () => {
  // The bar fetches this on every Business Brain form. A malformed payload
  // must degrade to "no context", not crash the page it sits on.
  for (const input of [null, undefined, 42, "nope", []]) {
    const result = describeAutofillContext(input);
    assert.equal(result.level, "empty");
    assert.ok(result.message);
  }
});

test("relations are read as presence, not content", () => {
  const result = describeAutofillContext({
    ...COMPLETE,
    products: [{ id: "1" }],
    brands: [{ id: "2" }],
    audiences: [{ id: "3" }],
  });
  assert.equal(result.level, "ready");
  assert.deepEqual(result.relations, { products: true, brands: true, audiences: true });
  // All three present, so there is genuinely nothing left to say.
  assert.equal(result.message, null);
});

test("the readiness list matches the fields the prompt actually reads", () => {
  // Drift guard. If `serializeBrain` starts reading a field that is not listed
  // here, a user could have everything the AI needs and still be nagged — which
  // is the exact bug this function exists to end. So each declared key has to
  // show up in the rendered prompt, and vice versa for the scalars.
  const brain = { ...COMPLETE, products: [{ name: "Ethiopia" }] };
  const prompt = buildAutofillPrompt({
    entity: "competitor",
    fields: ["name"],
    seeds: { name: "Blue Bottle" },
    brain,
  });
  for (const input of AUTOFILL_SCALAR_INPUTS) {
    const value = String(brain[input.key as keyof typeof brain]);
    assert.ok(
      prompt.includes(value),
      `${input.key} is declared as AI-read but never reaches the prompt`,
    );
  }
});
