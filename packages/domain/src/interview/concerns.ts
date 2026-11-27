import { z } from "zod";

/**
 * Maps the deterministic completeness `missingItems` labels to interview
 * concerns, and ranks them by how important they are to collect conversationally.
 *
 * Lower priority index = asked first. Priority is informational: product/
 * audience/brand facts come before recency bookkeeping (which the onboarding
 * form usually provides anyway).
 */
export const CONCERN_PRIORITY: Record<string, number> = {
  "Business description": 0,
  "At least one product or service defined": 1,
  "At least one target audience segment": 2,
  "Target audience interests, age range, and location": 3,
  "Website URL": 4,
  "Brand tone and voice": 5,
  "Brand name": 6,
  "Brand color palette": 7,
  "Contact email or phone": 8,
  "At least one competitor identified": 9,
  "At least one past campaign or ad recorded": 10,
  "Business name": 11,
  "Country": 12,
  "City / location": 13,
};

const DEFAULT_PRIORITY = 100;

export function concernPriority(topic: string): number {
  const key = topic.trim();
  return CONCERN_PRIORITY[key] ?? DEFAULT_PRIORITY;
}

/**
 * Sorts concern labels by priority (lowest index first), stable for ties.
 */
export function sortConcernsByPriority(labels: string[]): string[] {
  return [...labels].sort(
    (a, b) => concernPriority(a) - concernPriority(b),
  );
}

/**
 * Builds a Zod schema that constrains the extracted `topic` field to one of the
 * known concern labels. Used at runtime so the LLM cannot invent new topics.
 */
export function buildTopicLabelSchema(labels: string[]): z.ZodType<string> {
  const unique = [...new Set(labels)].filter((label) => label.trim().length > 0);
  // "none" is always allowed: the parser prompt instructs the LLM to answer
  // "none" when an answer does not address any known concern, so the schema
  // must accept it or every off-topic answer fails validation.
  const allowed = [...unique, "none"];
  return z
    .union(
      allowed.map((label) => z.literal(label)) as [
        z.ZodLiteral<string>,
        z.ZodLiteral<string>,
        ...z.ZodLiteral<string>[],
      ],
    )
    .describe("One of the listed concern labels, or 'none'") as z.ZodType<string>;
}