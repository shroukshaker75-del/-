import test from "node:test";
import assert from "node:assert/strict";
import { checkTextAgainstRules, compliesWithRules, renderRulesForPrompt } from "./rules";

const RULES = [
  { type: "FORBID" as const, category: "claims", value: "guaranteed results" },
  { type: "FORBID" as const, category: "claims", value: "get rich quick" },
  { type: "REQUIRE" as const, category: "cta", value: "Book a Free Audit" },
];

test("FORBID flags a forbidden phrase word-boundary aware", () => {
  const v = checkTextAgainstRules("We promise guaranteed results tomorrow.", [{ type: "FORBID", category: "claims", value: "guaranteed results" }]);
  assert.equal(v.length, 1);
  assert.ok(v[0].detail.includes("guaranteed results"));
});

test("REQUIRE flags a missing required element", () => {
  const v = checkTextAgainstRules("This is a cute ad with no cta here.", [{ type: "REQUIRE", category: "cta", value: "Book a Free Audit" }]);
  assert.equal(v.length, 1);
  assert.equal(v[0].type, "REQUIRE");
});

test("clean text passes and compliesWithRules returns true", () => {
  const text = "Book a Free Audit today. We never promise instant success.";
  const v = checkTextAgainstRules(text, RULES);
  assert.deepEqual(v, []);
  assert.equal(compliesWithRules(text, RULES), true);
});

test("renderRulesForPrompt shapes rules for LLM injection", () => {
  const block = renderRulesForPrompt(RULES);
  assert.ok(block.includes("Never use/include"));
  assert.ok(block.includes("Always include/require"));
  assert.equal(renderRulesForPrompt([]), "");
});