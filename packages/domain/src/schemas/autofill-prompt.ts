import type { AutofillEntity, AutofillSeed } from "../schemas/autofill";

// ─── Autofill prompt builder ──────────────────────────────────────────────────
//
// Promptware, not logic. The route owns validation and field-picking
// afterwards; this module only assembles the request.
//
// The central instruction is restraint. The user is looking at a short form
// with two visible inputs and expects the rest to be filled, so the model must
// commit to real, specific values rather than hedging with "various" or
// "they may". But it is still producing *guesses* about a real business, which
// is why the result never persists on its own — so a confident, checkable
// answer beats a cautious non-answer.

export const AUTOFILL_SYSTEM_PROMPT =
  "You help a small-business owner fill in a short marketing form. They gave you " +
  "one or two plain answers and you fill in the remaining fields. You write like a " +
  "competent marketing hire who has read their website: concrete, specific, and " +
  "immediately useful. You never return placeholders, template filler, or hedging " +
  "words like 'various', 'many', 'they may', or 'it depends'. You never invent " +
  "statistics, customer names, or results. If the business context genuinely does " +
  "not support a field, you omit that key rather than padding it.";

/**
 * Per-entity field guide.
 *
 * These names are copied from the real form state types (`AudienceFormState`,
 * `BrandFormState`, `CompetitorFormState`, `ProductFormState`,
 * `ServiceFormState` in `apps/web/src/components/business-brain/use-*-form.ts`).
 * They must stay in sync with those forms: a key the model invents is a value
 * the form has no input for, so it would be silently dropped and the user would
 * just see a half-filled form with no explanation.
 *
 * Every field here is a plain string input. Comma-separated lists are how the
 * forms represent arrays, so the model writes them that way.
 */
const ENTITY_GUIDE: Record<AutofillEntity, { what: string; fields: string }> = {
  audience: {
    what: "customer audience — the group of people who buy this kind of thing",
    fields:
      'Fields: "name", "description", "ageMin", "ageMax", "locations", "gender", ' +
      '"interests", "incomeRange", "problems", "goals", "objections", ' +
      '"buyingBehavior". "ageMin"/"ageMax" are whole numbers written as text ' +
      '(e.g. "25"). "locations", ' +
      '"gender" and "interests" are comma-separated. Keep "problems" (what hurts ' +
      'today), "goals" (what they want) and "objections" (why they hesitate) ' +
      'distinct — objections are the reasons NOT to buy.',
  },
  brand: {
    what: "brand — the look, voice and promise of the business",
    fields:
      'Fields: "brandName", "colors", "fonts", "tone", "voice", "positioning", ' +
      '"tagline", "visualStyle", "forbiddenTerms", "preferredTerminology". ' +
      '"voice" is HOW the brand speaks (e.g. "plain-spoken, encouraging"); "tone" is ' +
      'the attitude behind it. Keep the tagline under 8 words. "colors" and "fonts" ' +
      'use KEY:VALUE pairs, not a plain list — see the format rules below. ' +
      '"forbiddenTerms" and "preferredTerminology" are comma-separated words.',
  },
  competitor: {
    what: "competitor business",
    fields:
      'Fields: "name", "products", "pricing", "socialAccounts", "strengths", ' +
      '"weaknesses", "positioning". Comma-separated lists for "products", ' +
      '"strengths" and "weaknesses". "pricing" uses KEY:VALUE pairs — see the ' +
      'format rules below. Be fair: weaknesses are genuine gaps a customer would ' +
      'notice, not insults.',
  },
  product: {
    what: "product",
    fields:
      'Fields: "name", "description", "price", "cost", "margin", "features", ' +
      '"benefits", "targetCustomer". Comma-separated lists for "features" and ' +
      '"benefits". "price" and "cost" are amounts written as text (e.g. "19.99"), ' +
      '"margin" is a percentage written as text (e.g. "40%"). Features is what it ' +
      'does; benefits is what the customer gets out of that.',
  },
  service: {
    what: "service",
    fields:
      'Fields: "name", "description", "price", "benefits", "targetCustomer", ' +
      '"location", "availability". "benefits" is comma-separated. "price" is an ' +
      'amount written as text (e.g. "450"). "availability" is when they can ' +
      'actually deliver (e.g. "within 2 weeks").',
  },
};

/**
 * Fields the model must never fill in, because a wrong value is worse than a
 * blank one: you cannot invent a real URL, handle, or price the owner knows.
 * `logoUrl` and `socialAccounts` are the obvious cases — a hallucinated
 * instagram handle sends users to someone else's business.
 */
const NEVER_INVENT: Record<AutofillEntity, string[]> = {
  audience: [],
  brand: ["logoUrl"],
  competitor: ["websiteUrl", "socialAccounts"],
  product: [],
  service: [],
};

/**
 * Fields the forms parse as KEY:VALUE records, not lists.
 *
 * These need their own format rule because the generic "comma-separated" rule
 * is wrong for them: `toRecord` splits each pair on the first colon, so
 * "primary: #1c1917, accent: #c2703d" becomes two colour entries while a plain
 * list "red, blue" collapses into a single key called `red`.
 */
const KEY_VALUE_FIELDS: Record<AutofillEntity, string[]> = {
  audience: [],
  brand: ["colors", "fonts"],
  competitor: ["pricing", "socialAccounts"],
  product: [],
  service: [],
};

/** Seeds the user left blank contribute nothing — only include real answers. */
function serializeSeeds(seeds: AutofillSeed): string {
  const lines: string[] = [];
  const push = (label: string, value: string | undefined) => {
    if (typeof value === "string" && value.trim().length > 0) {
      lines.push(`${label}: ${value.trim()}`);
    }
  };
  push("Name", seeds.name);
  push("What they do / description", seeds.description);
  push("Industry", seeds.industry);
  push("What they sell", seeds.whatYouSell);
  return lines.join("\n");
}

/** A compact digest of the brain so autofill builds on what is already known. */
function serializeBrain(brain: unknown): string {
  if (brain === null || typeof brain !== "object") return "";
  const record = brain as Record<string, unknown>;
  const lines: string[] = [];

  const str = (key: string): string | null => {
    const value = record[key];
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
  };

  const name = str("businessName");
  const industry = str("industry");
  const description = str("businessDescription");
  if (name) lines.push(`Business: ${name}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (description) lines.push(`Description: ${description}`);

  const list = (key: string, label: string): void => {
    const value = record[key];
    if (!Array.isArray(value) || value.length === 0) return;
    const items = value
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (item !== null && typeof item === "object") {
          const obj = item as Record<string, unknown>;
          const itemName = typeof obj.name === "string" ? obj.name : typeof obj.brandName === "string" ? obj.brandName : null;
          return itemName ?? null;
        }
        return null;
      })
      .filter((item): item is string => item !== null && item.length > 0);
    if (items.length > 0) lines.push(`${label}: ${items.join("; ")}`);
  };

  list("products", "Products");
  list("services", "Services");
  list("brands", "Brands");
  list("audiences", "Audiences");

  return lines.join("\n");
}

/**
 * The three Business Brain scalar fields `serializeBrain` reads, in the order
 * they matter, with the label the UI shows for each.
 *
 * This is the single list the "you have enough context" check is built from, so
 * the readiness answer and the prompt can never disagree about what the AI
 * actually sees. Adding a field to `serializeBrain` without adding it here is
 * the one drift worth watching; the comment on each entry says what it buys.
 */
export const AUTOFILL_SCALAR_INPUTS = [
  {
    key: "businessName",
    label: "Business name",
    // Identity. Without it the model cannot tell which business it is writing
    // for, and every suggestion drifts toward the industry average.
    why: "tells the AI which business it is writing for",
  },
  {
    key: "industry",
    label: "Industry",
    // Framing. Narrows vocabulary, competitor assumptions and tone.
    why: "narrows the language and assumptions the AI uses",
  },
  {
    key: "businessDescription",
    label: "What the business does",
    // The substantive one. Products, audiences and the brand hang off this.
    why: "the actual substance the AI fills everything else from",
  },
] as const;

/**
 * How much Business Brain context autofill has, for the bar above a form.
 *
 * Three states, because the UI genuinely needs three:
 * - `ready`   — all three scalars present. The bar must stay silent: telling a
 *   user who has already filled in their profile to go fill in their profile is
 *   the nagging this type exists to end.
 * - `partial` — at least one present, so the AI has something to work from, but
 *   the list of what's missing is worth showing once.
 * - `empty`   — nothing. Worth pointing at the profile form.
 *
 * Relations (products, brand, audiences) are counted but never *required*:
 * a brand has no audience row yet on a first run and the user still deserves
 * help, so a missing relation is a suggestion, not a blocker.
 */
export type AutofillContextLevel = "empty" | "partial" | "ready";

export interface AutofillContext {
  level: AutofillContextLevel;
  /** Labels of the scalar fields that are filled, in `AUTOFILL_SCALAR_INPUTS` order. */
  filled: string[];
  /** Labels of the scalar fields that are blank. */
  missing: string[];
  /** Which optional relation lists have at least one entry. */
  relations: { products: boolean; brands: boolean; audiences: boolean };
  /** One sentence for the UI, or null when there is nothing left to say. */
  message: string | null;
}

function nonEmpty(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function relationCount(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/**
 * Read the same fields `serializeBrain` reads, and report whether the profile is
 * rich enough to stop prompting. Pure and React-free so it is unit-testable.
 */
export function describeAutofillContext(brain: unknown): AutofillContext {
  const record: Record<string, unknown> =
    brain !== null && typeof brain === "object" ? (brain as Record<string, unknown>) : {};

  const filled: string[] = [];
  const missing: string[] = [];
  for (const input of AUTOFILL_SCALAR_INPUTS) {
    if (nonEmpty(record[input.key])) filled.push(input.label);
    else missing.push(input.label);
  }

  const relations = {
    products: relationCount(record.products) > 0,
    brands: relationCount(record.brands) > 0,
    audiences: relationCount(record.audiences) > 0,
  };

  const level: AutofillContextLevel =
    missing.length === 0 ? "ready" : filled.length === 0 ? "empty" : "partial";

  let message: string | null = null;
  if (level === "ready") {
    // `null` here is load-bearing, not a shrug. The bar uses it to go silent.
    //
    // An earlier version still emitted "adding products, brand, customers
    // would sharpen the suggestions" at this level, which quietly reintroduced
    // the bug one layer down: the user silenced one prompt and was handed
    // another, with no way to silence that one either. A ready brain means done.
    // Relation gaps stay in `relations` for callers that want to offer them as
    // part of normal onboarding, rather than as a standing complaint attached
    // to a feature that already works.
    message = null;
  } else {
    const missingText = missing.join(" and ");
    message =
      level === "empty"
        ? `The AI has no business context yet. Filling in ${missingText} on your Business Brain profile is what makes these suggestions specific.`
        : `Your Business Brain has ${filled.join(", ")} but no ${missingText}. Adding it makes these suggestions more specific.`;
  }

  return { level, filled, missing, relations, message };
}

export function buildAutofillPrompt(input: {
  entity: AutofillEntity;
  fields: readonly string[];
  seeds: AutofillSeed;
  brain?: unknown;
}): string {
  const guide = ENTITY_GUIDE[input.entity];
  const seedText = serializeSeeds(input.seeds);
  const brainText = serializeBrain(input.brain);
  const neverInvent = NEVER_INVENT[input.entity];
  const requested = input.fields.filter((field) => !neverInvent.includes(field));
  const keyValueFields = KEY_VALUE_FIELDS[input.entity].filter((field) =>
    requested.includes(field),
  );

  const sections: string[] = [
    // The restraint contract rides in the prompt rather than a system message:
    // `generateStructuredOutput` takes a single string across every provider,
    // and a rule that is only half-sent is worse than no rule at all. The
    // gateway appends its own structured-output instruction after this.
    AUTOFILL_SYSTEM_PROMPT,
    "",
    input.entity === "competitor"
      ? // Competitors are the one entity that is NOT the business: the form
        // describes the rival named in the answers, and the business context
        // above is background for comparison only. Without this framing a weak
        // model fills the form with the business's own products (verified live:
        // seed "Wix" came back as "Churn Prediction Dashboard").
        "Fill in this competitor business form for the COMPETITOR named in the " +
        "answers below — never for the business in the context above. " +
        "If the answers name no competitor, return an empty object rather " +
        "than inventing one."
      : `Fill in this ${guide.what} form for the business described below.`,
    "",
    "=== BUSINESS CONTEXT (already known — do not contradict) ===",
    brainText.length > 0 ? brainText : "(nothing saved yet — rely on the answers below)",
    "",
  ];

  if (seedText.length > 0) {
    sections.push("=== ANSWERS FROM THE USER ===", seedText, "");
  }

  sections.push(
    "=== FIELD REFERENCE ===",
    guide.fields,
    "",
    "=== YOUR TASK ===",
    requested.length > 0
      ? `Return a value for every one of these ${requested.length} field name(s):`
      : "You have nothing to fill in — return an empty object.",
    requested.map((field) => `- ${field}`).join("\n"),
    "",
    "Rules:",
    "- Return EXACTLY these keys and no others.",
    "- Do not repeat the user's own answers back to them unless that field is on the list.",
    "- EVERY value is a JSON string, never a number, boolean, array or object.",
    "- List-shaped fields are comma-separated strings, not JSON arrays.",
    "- Number-shaped fields (ageMin, ageMax, price, cost, margin) are written as text: \"25\", \"19.99\" — no currency symbol, no units.",
    "- Keep single-line fields under 25 words and long ones under 60.",
    "- Write in plain language, not marketing-speak.",
    "- Skip a field entirely if you have nothing honest to put in it — a blank input is better than a wrong one.",
  );

  if (neverInvent.length > 0) {
    sections.push(
      `- Never invent a value for ${neverInvent.join(", ")}. A made-up URL or handle ` +
        "would send customers to the wrong business. Leave them out.",
    );
  }

  if (keyValueFields.length > 0) {
    sections.push(
      `- ${keyValueFields.join(", ")} must be KEY:VALUE pairs separated by commas, ` +
        'e.g. "primary:#1c1917, accent:#c2703d". A plain comma-separated list of ' +
        "values would be stored as a single malformed entry.",
    );
  }

  sections.push(
    "- Add a \"notes\" key with one short sentence (max 20 words) on what shaped your answers.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. Shape:",
    '{ "<field>": "<text>", "notes": "<one sentence>" }',
  );

  return sections.join("\n");
}
