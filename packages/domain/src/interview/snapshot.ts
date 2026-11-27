import { z } from "zod";
import type {
  CompletenessAudience,
  CompletenessBrand,
  CompletenessInput,
} from "../business-brain/completeness";
import { ContactInfoSchema, type ContactInfo } from "../schemas/business-brain";
import type { InterviewFacts } from "./facts";

// ─── BrainSnapshot ────────────────────────────────────────────────────────────
// A serializable, optionally-partial view of the Business Brain used to rebuild
// the interview engine between requests (stateless demo mode) and to compute
// live completeness. All business fields are optional so an empty interview can
// start from scratch.

export const BrainSnapshotSchema = z.object({
  businessName: z.string().max(200).optional(),
  industry: z.string().max(120).optional(),
  country: z.string().max(120).optional(),
  city: z.string().max(120).optional(),
  websiteUrl: z.string().max(2000).optional(),
  businessDescription: z.string().max(2000).optional(),
  contactInfo: ContactInfoSchema.optional().nullable(),
  productsServices: z.array(z.string().min(1).max(300)).max(50).optional(),
  pricingModel: z.string().max(120).optional(),
  productIds: z.array(z.string()).optional(),
  serviceIds: z.array(z.string()).optional(),
  audienceIds: z.array(z.string()).optional(),
  brandIds: z.array(z.string()).optional(),
  competitorIds: z.array(z.string()).optional(),
  marketingHistoryIds: z.array(z.string()).optional(),
  audiences: z
    .array(
      z.object({
        interests: z.array(z.string()).optional(),
        ageMin: z.number().int().optional(),
        ageMax: z.number().int().optional(),
        locations: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  brands: z
    .array(
      z.object({
        brandName: z.string().optional(),
        colors: z.record(z.string(), z.string()).optional(),
        tone: z.string().optional(),
        voice: z.string().optional(),
      }),
    )
    .optional(),
});

export type BrainSnapshot = z.infer<typeof BrainSnapshotSchema>;

// ─── Conversion helpers ───────────────────────────────────────────────────────

interface RawRelationId {
  id: string;
}

interface RawBrain {
  businessName?: string;
  industry?: string;
  country?: string;
  city?: string;
  websiteUrl?: string | null;
  businessDescription?: string | null;
  contactInfo?: unknown;
  /** JSON column — Prisma types these as JsonValue; a string[] at runtime. */
  productsServices?: unknown;
  /** JSON column — usually a string at runtime. */
  pricingModel?: unknown;
  productIds?: string[];
  serviceIds?: string[];
  audienceIds?: string[];
  brandIds?: string[];
  competitorIds?: string[];
  marketingHistoryIds?: string[];
  products?: RawRelationId[];
  services?: RawRelationId[];
  audiences?: Array<RawRelationId & Partial<CompletenessAudience>>;
  brands?: Array<RawRelationId & Partial<CompletenessBrand>>;
  competitors?: RawRelationId[];
  marketingHistory?: RawRelationId[];
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) return value;
  return undefined;
}

function ids(
  idsField: string[] | undefined,
  relations: RawRelationId[] | undefined,
): string[] | undefined {
  if (Array.isArray(idsField) && idsField.length > 0) return idsField;
  if (Array.isArray(relations)) return relations.map((r) => r.id);
  return undefined;
}

/**
 * Converts a full Business Brain record (Prisma shape or any record with the
 * same field names, incl. relation arrays of `{ id }`) into a BrainSnapshot.
 * Nulls are normalized away so the snapshot serializes cleanly.
 */
export function toBrainSnapshot(brain: RawBrain): BrainSnapshot {
  return {
    businessName: nonEmpty(brain.businessName),
    industry: nonEmpty(brain.industry),
    country: nonEmpty(brain.country),
    city: nonEmpty(brain.city),
    websiteUrl: nonEmpty(brain.websiteUrl),
    businessDescription: nonEmpty(brain.businessDescription),
    contactInfo: (brain.contactInfo as ContactInfo | null | undefined) ?? undefined,
    productsServices:
      Array.isArray(brain.productsServices) && brain.productsServices.length > 0
        ? (brain.productsServices as string[])
        : undefined,
    pricingModel:
      typeof brain.pricingModel === "string" && brain.pricingModel.trim().length > 0
        ? brain.pricingModel
        : undefined,
    productIds: ids(brain.productIds, brain.products),
    serviceIds: ids(brain.serviceIds, brain.services),
    audienceIds: ids(brain.audienceIds, brain.audiences),
    brandIds: ids(brain.brandIds, brain.brands),
    competitorIds: ids(brain.competitorIds, brain.competitors),
    marketingHistoryIds: ids(brain.marketingHistoryIds, brain.marketingHistory),
    audiences:
      Array.isArray(brain.audiences) && brain.audiences.length > 0
        ? brain.audiences.map((a) => ({
            interests: Array.isArray(a.interests) ? a.interests : undefined,
            ageMin: typeof a.ageMin === "number" ? a.ageMin : undefined,
            ageMax: typeof a.ageMax === "number" ? a.ageMax : undefined,
            locations: Array.isArray(a.locations) ? a.locations : undefined,
          }))
        : undefined,
    brands:
      Array.isArray(brain.brands) && brain.brands.length > 0
        ? brain.brands.map((b) => ({
            brandName: nonEmpty(b.brandName),
            colors:
              typeof b.colors === "object" && b.colors !== null
                ? (b.colors as Record<string, string>)
                : undefined,
            tone: nonEmpty(b.tone),
            voice: nonEmpty(b.voice),
          }))
        : undefined,
  };
}

/**
 * Projects a BrainSnapshot + working interview facts into the shape consumed by
 * the deterministic completeness scorer. Interview-collected facts are merged
 * on top of the snapshot so live progress reflects both sources.
 */
export function buildCompletenessInput(
  brain: BrainSnapshot | null | undefined,
  facts: InterviewFacts,
): CompletenessInput {
  const input: CompletenessInput = {};

  if (brain) {
    input.businessName = nonEmpty(brain.businessName);
    input.industry = nonEmpty(brain.industry);
    input.country = nonEmpty(brain.country);
    input.city = nonEmpty(brain.city);
    input.websiteUrl = nonEmpty(brain.websiteUrl);
    input.businessDescription = nonEmpty(brain.businessDescription);
    if (brain.contactInfo) {
      input.contactInfo = {
        email: nonEmpty(brain.contactInfo.email),
        phone: nonEmpty(brain.contactInfo.phone),
      };
    }
    if (Array.isArray(brain.productIds)) input.productIds = brain.productIds;
    if (Array.isArray(brain.serviceIds)) input.serviceIds = brain.serviceIds;
    if (Array.isArray(brain.audienceIds)) input.audienceIds = brain.audienceIds;
    if (Array.isArray(brain.brandIds)) input.brandIds = brain.brandIds;
    if (Array.isArray(brain.competitorIds)) input.competitorIds = brain.competitorIds;
    if (Array.isArray(brain.marketingHistoryIds)) {
      input.marketingHistoryIds = brain.marketingHistoryIds;
    }
    if (Array.isArray(brain.audiences)) input.audiences = brain.audiences;
    if (Array.isArray(brain.brands)) input.brands = brain.brands;
  }

  // ─── Interview facts override / extend the snapshot ─────────────────────────
  if (facts.businessName) input.businessName = facts.businessName;
  if (facts.industry) input.industry = facts.industry;
  if (facts.country) input.country = facts.country;
  if (facts.city) input.city = facts.city;
  if (facts.websiteUrl) input.websiteUrl = facts.websiteUrl;
  if (facts.businessDescription) input.businessDescription = facts.businessDescription;

  if (Array.isArray(facts.productsServices) && facts.productsServices.length > 0) {
    // Virtual relation ids — the scorer only checks presence.
    input.productIds = facts.productsServices.map((_, i) => `interview-product-${i}`);
  }

  if (facts.contactEmail || facts.contactPhone) {
    input.contactInfo = {
      email: facts.contactEmail,
      phone: facts.contactPhone,
    };
  }

  if (facts.audience) {
    input.audienceIds = ["interview-audience"];
    input.audiences = [
      {
        interests: facts.audience.interests,
        ageMin: facts.audience.ageMin,
        ageMax: facts.audience.ageMax,
        locations: facts.audience.locations,
      },
    ];
  }

  if (facts.brand) {
    input.brandIds = ["interview-brand"];
    input.brands = [
      {
        brandName: facts.brand.brandName,
        colors: facts.brand.colors ? { palette: facts.brand.colors } : undefined,
        tone: facts.brand.tone,
        voice: facts.brand.voice,
      },
    ];
  }

  if (Array.isArray(facts.competitors) && facts.competitors.length > 0) {
    input.competitorIds = facts.competitors.map(
      (_, i) => `interview-competitor-${i}`,
    );
  }

  if (Array.isArray(facts.marketingHistory) && facts.marketingHistory.length > 0) {
    input.marketingHistoryIds = facts.marketingHistory.map(
      (_, i) => `interview-campaign-${i}`,
    );
  }

  return input;
}