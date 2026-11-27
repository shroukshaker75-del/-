import type { PersonaGrounding } from "./types";

/**
 * Persona grounding assessment.
 *
 * The persona prompt has no way to refuse: when the Business Brain is thin the
 * model invents pains, goals, objections and platforms that look authoritative
 * and then get fed into content generation. This module scores the input that
 * actually reached the prompt so the route can (a) refuse the empty case and
 * (b) label the result honestly.
 */

/** What the prompt builder was given. Mirrors `serializeBrainContext`. */
export interface GroundingInput {
  businessDescription?: string | null;
  productsServices?: unknown;
  industry?: string | null;
  audienceCount: number;
  hasCustomerResearch: boolean;
}

/** Fields a user can fill in to make the next run meaningfully grounded. */
const REMEDY: Record<string, string> = {
  description: "add a business description",
  products: "add your products or services",
  audiences: "add at least one audience",
  research: "run customer research",
};

const STOPWORDS = new Set([
  "and", "the", "for", "with", "that", "this", "from", "our", "your", "are",
  "was", "were", "has", "have", "its", "their", "they", "you", "not", "but",
  "all", "any", "can", "will", "who", "what", "which", "into", "out", "off",
  "per", "via", "also", "more", "than", "then", "them", "these", "those",
]);

/** Lowercase word tokens of length >= 3, stopwords and noise removed. */
function tokenize(value: string | null | undefined): Set<string> {
  if (typeof value !== "string") return new Set();
  return new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 3 && !STOPWORDS.has(token)),
  );
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
}

/** Shared tokens between two token sets (case-insensitive, stopword-free). */
function overlap(a: Set<string>, b: Set<string>): string[] {
  return [...a].filter((token) => b.has(token));
}

/**
 * Score the grounding of a persona run.
 *
 * "high" requires at least one real customer signal (an audience or a completed
 * customer-research report) *plus* something describing the offer, and no
 * detected contradiction. Everything else is "low" — the personas are then
 * explicitly labelled as assumptions in the UI.
 */
export function assessPersonaGrounding(input: GroundingInput): PersonaGrounding {
  const description = (input.businessDescription ?? "").trim();
  const products = asStringList(input.productsServices);
  const audienceCount = Math.max(0, input.audienceCount ?? 0);

  const signals = {
    hasBusinessDescription: description.length > 0,
    hasProducts: products.length > 0,
    audienceCount,
    hasCustomerResearch: input.hasCustomerResearch,
  };

  const warnings: string[] = [];
  const missing: string[] = [];

  if (!signals.hasBusinessDescription) missing.push("description");
  if (!signals.hasProducts) missing.push("products");
  if (audienceCount === 0) missing.push("audiences");
  if (!signals.hasCustomerResearch) missing.push("research");

  // A description that shares no vocabulary with the stated industry (or the
  // listed products) is stale or copy-pasted data. The model resolves the
  // conflict silently, so surface it instead.
  const industryTokens = tokenize(input.industry);
  const descriptionTokens = tokenize(description);
  if (industryTokens.size > 0 && descriptionTokens.size > 0) {
    const productTokens = tokenize(products.join(" "));
    const shared = [...overlap(industryTokens, descriptionTokens), ...overlap(industryTokens, productTokens)];
    if (shared.length === 0) {
      warnings.push(
        `Your business description shares nothing with your industry ("${input.industry}"). ` +
          "Personas were generated from conflicting information — check the Business Brain.",
      );
    }
  }

  if (signals.hasBusinessDescription && description.length < 40) {
    warnings.push(
      "Your business description is very short, so most of each persona is an assumption.",
    );
  }

  if (missing.length > 0) {
    warnings.push(
      `No customer data was used for this run — ${missing.map((key) => REMEDY[key]).join(", ")}.`,
    );
  }

  const hasCustomerSignal = audienceCount > 0 || signals.hasCustomerResearch;
  const hasOfferSignal = signals.hasBusinessDescription || signals.hasProducts;
  const contradicted = warnings.some((warning) => warning.includes("conflicting information"));

  return {
    confidence: hasCustomerSignal && hasOfferSignal && !contradicted ? "high" : "low",
    signals,
    warnings,
  };
}

/**
 * True when the brain has nothing at all that could ground a persona — name
 * and industry only. Generating here would spend real tokens on pure fiction,
 * so the route refuses instead.
 */
export function isBrainGroundingEmpty(input: GroundingInput): boolean {
  return (
    !(input.businessDescription ?? "").trim() &&
    asStringList(input.productsServices).length === 0 &&
    (input.audienceCount ?? 0) === 0 &&
    !input.hasCustomerResearch
  );
}
