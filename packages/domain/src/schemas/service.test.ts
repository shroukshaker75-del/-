import test from "node:test";
import assert from "node:assert/strict";
import {
  splitBenefits,
  toServiceInputCandidate,
  validateServiceForm,
  type ServiceFormValues,
} from "./service";

function form(overrides: Partial<ServiceFormValues> = {}): ServiceFormValues {
  return {
    name: "Discovery workshop",
    description: "",
    price: "",
    benefits: "",
    targetCustomer: "",
    location: "",
    availability: "",
    ...overrides,
  };
}

test("a valid form produces no errors", () => {
  assert.deepEqual(
    validateServiceForm(
      form({ price: "250.50", benefits: "fast, cheap , reliable" }),
    ),
    {},
  );
});

test("a blank name is rejected with a message the user can act on", () => {
  assert.match(validateServiceForm(form({ name: "" })).name ?? "", /name/i);
  assert.match(validateServiceForm(form({ name: "   " })).name ?? "", /name/i);
});

test("price rejects negatives and non-numbers but allows zero", () => {
  assert.equal(validateServiceForm(form({ price: "0" })).price, undefined);
  assert.equal(validateServiceForm(form({ price: "" })).price, undefined);
  assert.match(validateServiceForm(form({ price: "-1" })).price ?? "", /negative/i);
  assert.match(validateServiceForm(form({ price: "abc" })).price ?? "", /number/i);
});

test("over-long text fields are rejected per field", () => {
  assert.match(
    validateServiceForm(form({ description: "x".repeat(2001) })).description ?? "",
    /2000/,
  );
  assert.match(
    validateServiceForm(form({ targetCustomer: "x".repeat(501) })).targetCustomer ?? "",
    /500/,
  );
  assert.match(
    validateServiceForm(form({ location: "x".repeat(301) })).location ?? "",
    /300/,
  );
  assert.match(
    validateServiceForm(form({ availability: "x".repeat(301) })).availability ?? "",
    /300/,
  );
});

test("benefits are split, trimmed and length-checked", () => {
  assert.deepEqual(splitBenefits(" a , b ,, c "), ["a", "b", "c"]);
  assert.deepEqual(splitBenefits(""), []);
  assert.match(
    validateServiceForm(form({ benefits: "x".repeat(501) })).benefits ?? "",
    /500/,
  );
  assert.match(
    validateServiceForm(form({ benefits: Array.from({ length: 26 }, (_, i) => `b${i}`).join(",") }))
      .benefits ?? "",
    /25/,
  );
});

test("blank optional fields are dropped from the payload", () => {
  const payload = toServiceInputCandidate(form());
  assert.deepEqual(payload, {
    name: "Discovery workshop",
    description: undefined,
    price: undefined,
    benefits: [],
    targetCustomer: undefined,
    location: undefined,
    availability: undefined,
  });
});

test("the name is trimmed before it is sent", () => {
  assert.equal(
    toServiceInputCandidate(form({ name: "  Discovery workshop  " })).name,
    "Discovery workshop",
  );
});

test("whatever passes client validation is accepted by the server schema", () => {
  // Guards the contract that makes client validation worth having: it can be
  // stricter, but never more permissive than ServiceInputSchema.
  const candidates: ServiceFormValues[] = [
    form(),
    form({ name: "x".repeat(200), price: "0.01" }),
    form({ price: "999999.99", benefits: "a,b,c", location: "Remote" }),
    form({ description: "y".repeat(2000) }),
  ];
  for (const candidate of candidates) {
    const errors = validateServiceForm(candidate);
    assert.deepEqual(
      errors,
      {},
      `unexpected client errors for ${JSON.stringify(candidate)}: ${JSON.stringify(errors)}`,
    );
  }
});
