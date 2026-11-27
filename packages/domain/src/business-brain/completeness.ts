import { z } from "zod";

// Weighted completeness checklist. Weights sum to 100.
// Scoring is deterministic: for each section we check if the required data is present.

export const CompletenessResultSchema = z.object({
  score: z.number().int().min(0).max(100),
  missingItems: z.array(z.string()),
});

export type CompletenessResult = z.infer<typeof CompletenessResultSchema>;

// ─── Input types for completeness calculation ─────────────────────────────────

export interface CompletenessAudience {
  interests?: unknown;
  ageMin?: unknown;
  ageMax?: unknown;
  locations?: unknown;
}

export interface CompletenessBrand {
  brandName?: unknown;
  colors?: unknown;
  tone?: unknown;
  voice?: unknown;
}

export interface CompletenessInput {
  businessName?: unknown;
  industry?: unknown;
  country?: unknown;
  city?: unknown;
  websiteUrl?: unknown;
  businessDescription?: unknown;
  contactInfo?: unknown;
  productIds?: string[];
  serviceIds?: string[];
  audienceIds?: string[];
  audiences?: CompletenessAudience[];
  brandIds?: string[];
  brands?: CompletenessBrand[];
  competitorIds?: string[];
  marketingHistoryIds?: string[];
}

// ─── Weighted checklist sections ──────────────────────────────────────────────

interface ChecklistSection {
  weight: number;
  // Each function returns a human-readable label if the requirement is missing,
  // or null if the requirement is satisfied.
  checks: Array<(data: CompletenessInput) => string | null>;
}

function hasString(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function hasArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

function isNonEmptyObject(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0
  );
}

function buildChecklist(): ChecklistSection[] {
  return [
    {
      // Business identity basics — 15 pts
      weight: 15,
      checks: [
        (d) => (hasString(d.businessName) ? null : "Business name"),
        (d) => (hasString(d.industry) ? null : "Industry"),
      ],
    },
    {
      // Contact info + location — 10 pts
      weight: 10,
      checks: [
        (d) => {
          const email = (d.contactInfo as { email?: string } | null)?.email;
          const phone = (d.contactInfo as { phone?: string } | null)?.phone;
          return hasString(email) || hasString(phone) ? null : "Contact email or phone";
        },
        (d) => (hasString(d.country) ? null : "Country"),
        (d) => (hasString(d.city) ? null : "City / location"),
      ],
    },
    {
      // Website + description — 10 pts
      weight: 10,
      checks: [
        (d) => (hasString(d.websiteUrl) ? null : "Website URL"),
        (d) => (hasString(d.businessDescription) ? null : "Business description"),
      ],
    },
    {
      // Products/Services defined (at least one) — 20 pts
      weight: 20,
      checks: [
        (d) => {
          const hasProducts = d.productIds && d.productIds.length > 0;
          const hasServices = d.serviceIds && d.serviceIds.length > 0;
          return hasProducts || hasServices
            ? null
            : "At least one product or service defined";
        },
      ],
    },
    {
      // Audience defined (at least one segment with age/location/interests) — 15 pts
      weight: 15,
      checks: [
        (d) =>
          d.audienceIds && d.audienceIds.length > 0
            ? null
            : "At least one target audience segment",
        (d) => {
          const audiences = d.audiences ?? [];
          const hasInterests = audiences.some((a) => hasArray(a.interests));
          const hasAgeRange = audiences.some(
            (a) => a.ageMin != null || a.ageMax != null,
          );
          const hasLocations = audiences.some((a) => hasArray(a.locations));
          return hasInterests && hasAgeRange && hasLocations
            ? null
            : "Target audience interests, age range, and location";
        },
      ],
    },
    {
      // Brand defined (name/colors/tone/voice) — 10 pts
      weight: 10,
      checks: [
        (d) => {
          const brands = d.brands ?? [];
          return brands.some((b) => hasString(b.brandName))
            ? null
            : "Brand name";
        },
        (d) => {
          const brands = d.brands ?? [];
          return brands.some((b) => isNonEmptyObject(b.colors))
            ? null
            : "Brand color palette";
        },
        (d) => {
          const brands = d.brands ?? [];
          return brands.some((b) => hasString(b.tone) || hasString(b.voice))
            ? null
            : "Brand tone and voice";
        },
      ],
    },
    {
      // Competitors (at least one) — 10 pts
      weight: 10,
      checks: [
        (d) =>
          d.competitorIds && d.competitorIds.length > 0
            ? null
            : "At least one competitor identified",
      ],
    },
    {
      // Marketing history (at least one campaign/ad recorded) — 10 pts
      weight: 10,
      checks: [
        (d) =>
          d.marketingHistoryIds && d.marketingHistoryIds.length > 0
            ? null
            : "At least one past campaign or ad recorded",
      ],
    },
  ];
}

/**
 * Calculates a deterministic, weighted completeness score (0-100) for a Business
 * Brain record. Each section contributes its weight only if all of its checks
 * pass; otherwise its weight is lost and each unmet check is added to missingItems.
 */
export function calculateBusinessBrainCompleteness(
  data: unknown,
): CompletenessResult {
  const brain = data as CompletenessInput;
  const checklist = buildChecklist();

  let score = 0;
  const missingItems: string[] = [];

  for (const section of checklist) {
    let sectionComplete = true;
    for (const check of section.checks) {
      const label = check(brain);
      if (label !== null) {
        sectionComplete = false;
        missingItems.push(label);
      }
    }
    if (sectionComplete) {
      score += section.weight;
    }
  }

  return { score, missingItems };
}
