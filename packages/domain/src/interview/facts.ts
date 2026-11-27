import { z } from "zod";

// ─── Business facts extracted from interview answers ──────────────────────────
// A plain, serializable record of everything the AI interview has learned.
// The LLM fills partial updates; the engine merges them into a cumulative view.

export const InterviewFactsSchema = z.object({
  businessName: z.string().min(1).max(200).optional(),
  industry: z.string().min(1).max(120).optional(),
  country: z.string().min(1).max(120).optional(),
  city: z.string().min(1).max(120).optional(),
  websiteUrl: z.string().max(2000).optional(),
  businessDescription: z.string().min(1).max(2000).optional(),
  productsServices: z.array(z.string().min(1).max(300)).max(50).optional(),
  pricingModel: z.string().min(1).max(120).optional(),
  contactEmail: z.string().max(200).optional(),
  contactPhone: z.string().max(50).optional(),
  audience: z
    .object({
      description: z.string().max(500).optional(),
      ageMin: z.number().int().min(0).max(120).optional(),
      ageMax: z.number().int().min(0).max(120).optional(),
      locations: z.array(z.string().min(1).max(200)).max(50).optional(),
      interests: z.array(z.string().min(1).max(300)).max(50).optional(),
      problems: z.array(z.string().min(1).max(500)).max(50).optional(),
      goals: z.array(z.string().min(1).max(500)).max(50).optional(),
    })
    .optional(),
  brand: z
    .object({
      brandName: z.string().min(1).max(200).optional(),
      colors: z.string().min(1).max(300).optional(),
      tone: z.string().min(1).max(500).optional(),
      voice: z.string().min(1).max(500).optional(),
      tagline: z.string().min(1).max(300).optional(),
    })
    .optional(),
  competitors: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        websiteUrl: z.string().max(2000).optional().or(z.literal("")),
        strengths: z.array(z.string().min(1).max(500)).max(30).optional(),
        weaknesses: z.array(z.string().min(1).max(500)).max(30).optional(),
        notes: z.string().max(500).optional(),
      }),
    )
    .max(20)
    .optional(),
  marketingHistory: z
    .array(
      z.object({
        channel: z.string().min(1).max(200),
        description: z.string().max(500).optional(),
        results: z.string().max(500).optional(),
      }),
    )
    .max(20)
    .optional(),
});

export type InterviewFacts = z.infer<typeof InterviewFactsSchema>;

const EMPTY_FACTS: InterviewFacts = {};

function hasItems<T>(value: T[] | undefined): value is T[] {
  return Array.isArray(value) && value.length > 0;
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const k = key(item).trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    result.push(item);
  }
  return result;
}

/**
 * Merges newly extracted facts into a base facts object. Scalars override when
 * non-empty; nested `audience`/`brand` objects merge field-by-field; arrays
 * (products/services/competitors/campaigns) are unioned — nothing already
 * collected is ever dropped.
 */
export function mergeFacts(
  base: InterviewFacts | undefined,
  incoming: InterviewFacts | undefined,
): InterviewFacts {
  const current: InterviewFacts = base && Object.keys(base).length ? { ...base } : {};
  const next: InterviewFacts =
    incoming && Object.keys(incoming).length ? incoming : EMPTY_FACTS;

  const merged: InterviewFacts = { ...current };

  if (next.audience) {
    merged.audience = { ...(current.audience ?? {}), ...next.audience };
  }
  if (next.brand) {
    merged.brand = { ...(current.brand ?? {}), ...next.brand };
  }
  if (hasItems(next.productsServices)) {
    merged.productsServices = uniqueBy(
      [...(current.productsServices ?? []), ...next.productsServices],
      (item) => item,
    );
  }
  if (hasItems(next.competitors)) {
    merged.competitors = uniqueBy(
      [...(current.competitors ?? []), ...next.competitors],
      (item) => item.name,
    );
  }
  if (hasItems(next.marketingHistory)) {
    merged.marketingHistory = uniqueBy(
      [...(current.marketingHistory ?? []), ...next.marketingHistory],
      (item) => `${item.channel}${item.description ?? ""}`,
    );
  }

  // Scalars: override when the incoming value is non-empty.
  const scalarKeys = [
    "businessName",
    "industry",
    "country",
    "city",
    "websiteUrl",
    "businessDescription",
    "pricingModel",
    "contactEmail",
    "contactPhone",
  ] as const;

  for (const key of scalarKeys) {
    const value = next[key];
    if (value !== undefined && value !== null && value !== "") {
      merged[key] = value;
    }
  }

  return merged;
}

/**
 * Deterministic pre-extraction for trivially-patterned fields (email, phone,
 * URL). Runs in code — not via LLM — so a simple "reach me at x@y.com" can
 * never be lost to an extraction miss, and future callers can skip the LLM
 * entirely when only these fields are missing.
 */
export function extractDeterministicFacts(answer: string): InterviewFacts {
  const facts: InterviewFacts = {};
  if (!answer || !answer.trim()) return facts;

  const email = answer.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  if (email && email.length <= 200) facts.contactEmail = email;

  const url = answer.match(/https?:\/\/[^\s,;)]+|www\.[^\s,;)]+/i)?.[0];
  if (url && url.length <= 2000) {
    facts.websiteUrl = url.startsWith("http") ? url : `https://${url}`;
  }

  // Phone: needs ≥7 digits to avoid matching ages/counts/prices.
  const phoneCandidate = answer.match(/\+?[\d][\d\s\-()]{5,}[\d]/)?.[0];
  if (phoneCandidate) {
    const digits = phoneCandidate.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15 && phoneCandidate.length <= 50) {
      facts.contactPhone = phoneCandidate.trim();
    }
  }

  return facts;
}

/**
 * True when the facts record contains at least one usable piece of information.
 */
export function hasFacts(facts: InterviewFacts): boolean {
  return Object.keys(facts).some((key) => {
    const value = facts[key as keyof InterviewFacts];
    if (value === undefined || value === null || value === "") return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.keys(value).length > 0;
    return true;
  });
}