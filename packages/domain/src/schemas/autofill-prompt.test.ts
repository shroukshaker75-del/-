import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTOFILL_SYSTEM_PROMPT,
  buildAutofillPrompt,
} from "./autofill-prompt";

test("the restraint contract actually reaches the model", () => {
  // Regression guard: the system prompt used to be exported but never
  // included in the request, so every instruction about concrete values and
  // omitted keys was dead code.
  const prompt = buildAutofillPrompt({
    entity: "service",
    fields: ["name", "benefits"],
    seeds: {},
  });
  assert.ok(
    prompt.startsWith(AUTOFILL_SYSTEM_PROMPT),
    "the prompt does not carry the system contract",
  );
});

test("the prompt asks for exactly the requested fields", () => {
  const prompt = buildAutofillPrompt({
    entity: "audience",
    fields: ["name", "interests", "goals"],
    seeds: { name: "Gym members who travel" },
  });
  assert.match(prompt, /- name/);
  assert.match(prompt, /- interests/);
  assert.match(prompt, /- goals/);
});

test("a field the form does not have is never requested", () => {
  const prompt = buildAutofillPrompt({
    entity: "audience",
    fields: ["name", "psychographics"],
    seeds: {},
  });
  assert.match(prompt, /- name/);
  // Field names come from the real form state, so anything the guide does not
  // list is a key the form has no input for.
  assert.doesNotMatch(prompt, /Return a value for every one of these \d+ field name\(s\):\n- psychographics/);
});

test("URL and handle fields are excluded with a stated reason", () => {
  const prompt = buildAutofillPrompt({
    entity: "competitor",
    fields: ["name", "positioning", "websiteUrl", "socialAccounts"],
    seeds: {},
  });
  assert.match(prompt, /Never invent a value for websiteUrl, socialAccounts/);
  assert.doesNotMatch(prompt, /^- websiteUrl$/m);
  assert.doesNotMatch(prompt, /^- socialAccounts$/m);
  assert.match(prompt, /^- positioning$/m);
});

test("blank seeds are omitted rather than sent as empty strings", () => {
  const prompt = buildAutofillPrompt({
    entity: "brand",
    fields: ["tone"],
    seeds: { name: "  ", description: "coffee roastery", industry: "" },
  });
  assert.match(prompt, /What they do \/ description: coffee roastery/);
  assert.doesNotMatch(prompt, /Industry:/);
  assert.doesNotMatch(prompt, /^Name:/m);
});

test("the prompt carries known brain facts so autofill does not contradict them", () => {
  const prompt = buildAutofillPrompt({
    entity: "product",
    fields: ["benefits"],
    seeds: {},
    brain: {
      businessName: "Golden Bean Roastery",
      industry: "coffee",
      products: [{ name: "Ethiopia Single Origin" }],
    },
  });
  assert.match(prompt, /Business: Golden Bean Roastery/);
  assert.match(prompt, /Products: Ethiopia Single Origin/);
});

test("a brain with nothing saved still yields a usable prompt", () => {
  const prompt = buildAutofillPrompt({
    entity: "service",
    fields: ["benefits"],
    seeds: { whatYouSell: "wedding photography" },
    brain: null,
  });
  assert.match(prompt, /nothing saved yet/);
  assert.match(prompt, /What they sell: wedding photography/);
});

test("no-seed, no-brain autofill still works", () => {
  const prompt = buildAutofillPrompt({
    entity: "service",
    fields: ["benefits", "targetCustomer"],
    seeds: {},
  });
  assert.doesNotMatch(prompt, /ANSWERS FROM THE USER/);
  assert.match(prompt, /- benefits/);
  assert.match(prompt, /- targetCustomer/);
});

test("the prompt never asks for a bare JSON number", () => {
  // The response schema hands the provider `{ "type": "string" }` for every
  // field, so a prompt telling the model to emit numbers is a contradiction the
  // gateway rejects as "expected string, received number" — the autofill
  // failure this guards.
  for (const entity of ["audience", "product", "service"] as const) {
    const prompt = buildAutofillPrompt({
      entity,
      fields: ["ageMin", "price"],
      seeds: {},
    });
    assert.doesNotMatch(prompt, /are (?:plain |bare )?numbers?\b/);
    assert.match(prompt, /EVERY value is a JSON string/);
  }
});

test("the opening line reads as a sentence for every entity", () => {
  // Guards a real bug: the entity description was spliced in after "the", so
  // the prompt opened with "Fill in the a brand — … form".
  for (const entity of ["audience", "brand", "product", "service"] as const) {
    const prompt = buildAutofillPrompt({ entity, fields: ["name"], seeds: {} });
    assert.doesNotMatch(prompt, /the a /);
    assert.match(prompt, /^Fill in this .* form for the business described below\.$/m);
  }
});

test("the competitor prompt frames the rival, not the business, as the subject", () => {
  // Verified live: with the generic opening, seed "Wix" came back as
  // "Churn Prediction Dashboard" — the model described the business itself.
  const prompt = buildAutofillPrompt({
    entity: "competitor",
    fields: ["name", "products"],
    seeds: { name: "Wix" },
  });
  assert.match(prompt, /for the COMPETITOR named in the answers below/);
  assert.match(prompt, /never for the business in the context above/);
  assert.match(prompt, /return an empty object rather than inventing one/);
});

test("KEY:VALUE fields get their own format rule, not the list rule", () => {
  // The generic "comma-separated" instruction is wrong for these: the forms
  // split each entry on its first colon, so a plain list would store as one
  // malformed entry.
  const prompt = buildAutofillPrompt({
    entity: "brand",
    fields: ["colors", "fonts"],
    seeds: {},
  });
  assert.match(prompt, /colors, fonts must be KEY:VALUE pairs separated by commas/);
  assert.match(prompt, /primary:#1c1917/);
});

test("the KEY:VALUE rule only names the fields actually requested", () => {
  const prompt = buildAutofillPrompt({
    entity: "brand",
    fields: ["colors", "tone"],
    seeds: {},
  });
  assert.match(prompt, /^- colors must be KEY:VALUE/m);
  assert.doesNotMatch(prompt, /fonts must be KEY:VALUE/);
});

test("competitor pricing is told the pair format, not a plain list", () => {
  const prompt = buildAutofillPrompt({
    entity: "competitor",
    fields: ["pricing", "strengths"],
    seeds: {},
  });
  assert.match(prompt, /pricing must be KEY:VALUE pairs/);
  // socialAccounts is never requested (URL/handle invention risk), so it must
  // not appear in the format rule either.
  assert.doesNotMatch(prompt, /socialAccounts must be KEY:VALUE/);
});
