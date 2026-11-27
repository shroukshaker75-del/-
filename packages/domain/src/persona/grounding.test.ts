import test from "node:test";
import assert from "node:assert/strict";
import { assessPersonaGrounding, isBrainGroundingEmpty } from "./grounding";

test("empty brain: name and industry only is refused", () => {
  const input = {
    businessDescription: null,
    productsServices: null,
    industry: "Specialty Coffee",
    audienceCount: 0,
    hasCustomerResearch: false,
  };
  assert.equal(isBrainGroundingEmpty(input), true);
});

test("empty brain: whitespace description does not count as grounding", () => {
  const input = {
    businessDescription: "   ",
    productsServices: [],
    industry: "Specialty Coffee",
    audienceCount: 0,
    hasCustomerResearch: false,
  };
  assert.equal(isBrainGroundingEmpty(input), true);
});

test("empty brain: any one signal is enough to proceed", () => {
  assert.equal(
    isBrainGroundingEmpty({
      businessDescription: "A roastery.",
      productsServices: null,
      industry: "Coffee",
      audienceCount: 0,
      hasCustomerResearch: false,
    }),
    false,
  );
  assert.equal(
    isBrainGroundingEmpty({
      businessDescription: null,
      productsServices: null,
      industry: "Coffee",
      audienceCount: 1,
      hasCustomerResearch: false,
    }),
    false,
  );
  assert.equal(
    isBrainGroundingEmpty({
      businessDescription: null,
      productsServices: null,
      industry: "Coffee",
      audienceCount: 0,
      hasCustomerResearch: true,
    }),
    false,
  );
});

test("confidence is low when only a description is available", () => {
  const grounding = assessPersonaGrounding({
    businessDescription: "Specialty coffee roaster and DTC subscription.",
    productsServices: null,
    industry: "Specialty Coffee",
    audienceCount: 0,
    hasCustomerResearch: false,
  });
  assert.equal(grounding.confidence, "low");
  assert.equal(grounding.signals.hasBusinessDescription, true);
  assert.equal(grounding.signals.audienceCount, 0);
  assert.ok(
    grounding.warnings.some((warning) => warning.includes("No customer data")),
  );
});

test("confidence is high with a customer signal plus an offer signal", () => {
  const grounding = assessPersonaGrounding({
    businessDescription: "Specialty coffee roaster and DTC subscription.",
    productsServices: ["Coffee Subscription"],
    industry: "Specialty Coffee",
    audienceCount: 2,
    hasCustomerResearch: true,
  });
  assert.equal(grounding.confidence, "high");
  assert.equal(grounding.warnings.length, 0);
});

test("customer research alone still needs an offer signal", () => {
  const grounding = assessPersonaGrounding({
    businessDescription: null,
    productsServices: null,
    industry: "Specialty Coffee",
    audienceCount: 0,
    hasCustomerResearch: true,
  });
  assert.equal(grounding.confidence, "low");
});

test("a description contradicting the industry is flagged and downgrades confidence", () => {
  const grounding = assessPersonaGrounding({
    businessDescription: "Winter boots and outdoor footwear.",
    productsServices: null,
    industry: "Specialty Coffee",
    audienceCount: 3,
    hasCustomerResearch: true,
  });
  assert.equal(grounding.confidence, "low");
  assert.ok(
    grounding.warnings.some((warning) => warning.includes("conflicting information")),
    "expected a contradiction warning",
  );
});

test("contradiction check ignores stopwords and matches on any shared token", () => {
  const grounding = assessPersonaGrounding({
    businessDescription: "We sell coffee beans and brewing gear for the home barista.",
    productsServices: null,
    industry: "Specialty Coffee",
    audienceCount: 1,
    hasCustomerResearch: false,
  });
  assert.ok(
    !grounding.warnings.some((warning) => warning.includes("conflicting information")),
    "shared token 'coffee' should prevent a contradiction warning",
  );
});

test("a very short description is called out as thin", () => {
  const grounding = assessPersonaGrounding({
    businessDescription: "A coffee shop.",
    productsServices: null,
    industry: "Specialty Coffee",
    audienceCount: 1,
    hasCustomerResearch: false,
  });
  assert.ok(
    grounding.warnings.some((warning) => warning.includes("very short")),
    "expected a short-description warning",
  );
});
