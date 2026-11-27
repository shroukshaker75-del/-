import { prisma } from "@ai-marketing-os/db";
import type { InterviewFacts } from "@ai-marketing-os/domain";
import { clampProductName, missingBrainProductNames } from "@/features/business-brain/contracts/products";

/**
 * Turns AI-interview facts into real database rows.
 *
 * The interview already collects everything the completeness scorer counts —
 * audiences, brand, competitors, marketing history — and the live in-page score
 * reflects it, because `buildCompletenessInput` reads the in-memory facts. But
 * `factsToBrainUpdate` only ever wrote the scalar columns plus the raw
 * `interviewFacts` JSON blob, so none of those entity groups became rows. The
 * moment the user left the interview the *persisted* score dropped back to
 * whatever the form had captured, and the answers they just gave looked like
 * they had been thrown away.
 *
 * Everything here is idempotent and only ever adds or fills in. The interview
 * runs one turn at a time and every turn re-sends the full cumulative facts, so
 * persistence runs on every answer; without stable keys each turn would insert
 * another copy of everything.
 */

/** Stable key for the single audience the interview builds up. */
const AUDIENCE_NAME = "Primary audience";

/** `MarketingHistory.type` is a non-nullable enum; the interview only gives a channel name. */
const _HISTORY_TYPES = ["CAMPAIGN", "AD", "CONTENT", "EMAIL"] as const;
type HistoryType = (typeof _HISTORY_TYPES)[number];

function inferHistoryType(channel: string): HistoryType {
  const c = channel.toLowerCase();
  if (/\b(ad|ads|advertis|ppc|paid)\b/.test(c)) return "AD";
  if (/\b(email|newsletter|mailing|drip)\b/.test(c)) return "EMAIL";
  if (/\b(content|blog|video|post|seo|social)\b/.test(c)) return "CONTENT";
  return "CAMPAIGN";
}

function trimmed(value: string | undefined | null): string | undefined {
  const v = typeof value === "string" ? value.trim() : "";
  return v.length > 0 ? v : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length > 0);
  return items.length > 0 ? items : undefined;
}

/**
 * Projects the accumulated interview facts onto writable BusinessBrain columns.
 *
 * Only non-empty values are included so an in-progress interview never wipes
 * data the user filled in via onboarding. `contactInfo` is merged field-by-field
 * rather than replaced: it is a single JSON column, so a later turn that only
 * learned an email would otherwise erase a phone number captured earlier.
 */
export function factsToBrainUpdate(
  facts: InterviewFacts,
  existingContactInfo?: unknown,
): Record<string, unknown> {
  const update: Record<string, unknown> = {};

  // Always persist the full facts blob so all entity groups round-trip.
  update.interviewFacts = facts;

  if (facts.businessName) update.businessName = facts.businessName;
  if (facts.industry) update.industry = facts.industry;
  if (facts.country) update.country = facts.country;
  if (facts.city) update.city = facts.city;
  if (facts.websiteUrl) update.websiteUrl = facts.websiteUrl;
  if (facts.businessDescription) update.businessDescription = facts.businessDescription;
  if (facts.productsServices && facts.productsServices.length > 0) {
    update.productsServices = facts.productsServices;
  }
  if (facts.pricingModel) update.pricingModel = facts.pricingModel;

  const prior =
    existingContactInfo && typeof existingContactInfo === "object" && !Array.isArray(existingContactInfo)
      ? (existingContactInfo as Record<string, unknown>)
      : {};
  const contactInfo: Record<string, string> = {};
  if (typeof prior.email === "string" && prior.email.trim()) contactInfo.email = prior.email.trim();
  if (typeof prior.phone === "string" && prior.phone.trim()) contactInfo.phone = prior.phone.trim();
  if (trimmed(facts.contactEmail)) contactInfo.email = facts.contactEmail!.trim();
  if (trimmed(facts.contactPhone)) contactInfo.phone = facts.contactPhone!.trim();
  if (Object.keys(contactInfo).length > 0) update.contactInfo = contactInfo;

  return update;
}

/**
 * Create the workspace's Business Brain if the interview is the thing that is
 * setting the workspace up.
 *
 * The interview used to be a dead end for a brainless workspace: it resolved the
 * org, collected a full business profile, then threw it away because persistence
 * was gated on `if (organizationId && orgBrain)`. The user answered every
 * question, was sent to the dashboard, and got `BRAIN_MISSING` from every
 * brain-scoped route plus the "Complete your onboarding" nag again — the exact
 * loop this was meant to fix.
 *
 * Returns the brain id, or null when there is not even enough to build a row
 * from (no workspace, or no way to name it).
 */
export async function ensureBrainForInterview(
  organizationId: string,
  facts: InterviewFacts,
): Promise<string | null> {
  const existing = await prisma.businessBrain.findUnique({
    where: { organizationId },
    select: { id: true },
  });
  if (existing) return existing.id;

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { name: true },
  });
  if (!org) return null;

  // businessName/industry/country/city are all non-nullable. The interview
  // collects them but may not have got that far yet, so fall back to the
  // workspace name and explicit placeholders — the columns get overwritten with
  // the real answers on a later turn, once the user has given them.
  const created = await prisma.businessBrain.create({
    data: {
      organizationId,
      businessName: trimmed(facts.businessName) ?? org.name,
      industry: trimmed(facts.industry) ?? "Unspecified",
      country: trimmed(facts.country) ?? "Unspecified",
      city: trimmed(facts.city) ?? "Unspecified",
    },
    select: { id: true },
  });
  return created.id;
}

/**
 * Write the interview's facts to the brain: scalar columns, the entity rows the
 * completeness scorer counts, and promoted product rows.
 *
 * `finished` is the engine's "nothing left to ask" signal. It marks the
 * workspace's onboarding complete so the interview is a real alternative entry
 * path to the form, not a second way to end up in the nag loop. An existing
 * timestamp is never overwritten.
 *
 * Best-effort by design: a failed entity insert must not lose the answers, so
 * each group is attempted independently and failures are logged.
 */
export async function persistInterviewFacts(options: {
  organizationId: string;
  brainId: string;
  facts: InterviewFacts;
  existingContactInfo?: unknown;
  finished: boolean;
}): Promise<void> {
  const { organizationId, brainId, facts, existingContactInfo, finished } = options;

  const update = factsToBrainUpdate(facts, existingContactInfo);
  if (finished) {
    const current = await prisma.businessBrain.findUnique({
      where: { organizationId },
      select: { onboardingCompletedAt: true },
    });
    if (!current?.onboardingCompletedAt) update.onboardingCompletedAt = new Date();
  }

  try {
    await prisma.businessBrain.update({ where: { organizationId }, data: update });
  } catch (error) {
    console.error("Interview brain update failed:", error);
  }

  // ─── Entity groups ────────────────────────────────────────────────────────
  // Each is independent: a failure in one must not stop the others, and the
  // scalar write above has already saved the answers either way.

  if (facts.audience) {
    try {
      const a = facts.audience;
      // Absent values are omitted rather than set to null: the interview is
      // cumulative and often partial, so writing nulls would erase values the
      // user already gave in the form.
      const data = {
        description: trimmed(a.description),
        ageMin: typeof a.ageMin === "number" ? a.ageMin : undefined,
        ageMax: typeof a.ageMax === "number" ? a.ageMax : undefined,
        locations: stringList(a.locations),
        interests: stringList(a.interests),
        problems: stringList(a.problems),
        goals: stringList(a.goals),
      };
      const current = await prisma.audience.findFirst({
        where: { businessBrainId: brainId, name: AUDIENCE_NAME },
        select: { id: true },
      });
      if (current) {
        await prisma.audience.update({ where: { id: current.id }, data });
      } else {
        await prisma.audience.create({
          data: { organizationId, businessBrainId: brainId, name: AUDIENCE_NAME, ...data },
        });
      }
    } catch (error) {
      console.error("Interview audience persistence failed:", error);
    }
  }

  if (facts.brand) {
    try {
      const b = facts.brand;
      const palette = trimmed(b.colors);
      const data = {
        brandName: trimmed(b.brandName),
        colors: palette ? { palette } : undefined,
        tone: trimmed(b.tone),
        voice: trimmed(b.voice),
        tagline: trimmed(b.tagline),
      };
      // Brand is one-per-brain by design (see the schema comment), so match on
      // the brain and fill in rather than adding a second brand.
      const current = await prisma.brand.findFirst({
        where: { businessBrainId: brainId },
        select: { id: true },
      });
      if (current) {
        await prisma.brand.update({ where: { id: current.id }, data });
      } else {
        await prisma.brand.create({
          data: { organizationId, businessBrainId: brainId, ...data },
        });
      }
    } catch (error) {
      console.error("Interview brand persistence failed:", error);
    }
  }

  for (const competitor of facts.competitors ?? []) {
    const name = trimmed(competitor.name);
    if (!name) continue;
    try {
      const data = {
        websiteUrl: trimmed(competitor.websiteUrl),
        strengths: stringList(competitor.strengths),
        weaknesses: stringList(competitor.weaknesses),
        positioning: trimmed(competitor.notes),
      };
      const current = await prisma.competitor.findFirst({
        where: { businessBrainId: brainId, name },
        select: { id: true },
      });
      if (current) {
        await prisma.competitor.update({ where: { id: current.id }, data });
      } else {
        await prisma.competitor.create({
          data: { organizationId, businessBrainId: brainId, name, ...data },
        });
      }
    } catch (error) {
      console.error(`Interview competitor persistence failed for "${name}":`, error);
    }
  }

  for (const entry of facts.marketingHistory ?? []) {
    const title = trimmed(entry.channel);
    if (!title) continue;
    try {
      const results = trimmed(entry.results);
      const data = {
        type: inferHistoryType(title),
        description: trimmed(entry.description),
        metrics: results ? { results } : undefined,
      };
      const current = await prisma.marketingHistory.findFirst({
        where: { businessBrainId: brainId, title },
        select: { id: true },
      });
      if (current) {
        await prisma.marketingHistory.update({ where: { id: current.id }, data });
      } else {
        await prisma.marketingHistory.create({
          data: { organizationId, businessBrainId: brainId, title, ...data },
        });
      }
    } catch (error) {
      console.error(`Interview marketing history persistence failed for "${title}":`, error);
    }
  }

  // ─── Products ─────────────────────────────────────────────────────────────
  // Same disconnect onboarding had: the interview collects `productsServices`
  // (a JSON array of strings on the brain, which the AI prompt builders read)
  // but the Products page reads the `Product` table. Only ever adds.
  try {
    const existing = await prisma.product.findMany({
      where: { organizationId },
      select: { name: true },
    });
    const toCreate = missingBrainProductNames(
      facts.productsServices,
      existing.map((p) => p.name),
    ).map((name) => clampProductName(name));

    if (toCreate.length > 0) {
      await prisma.product.createMany({
        data: toCreate.map((name) => ({
          organizationId,
          businessBrainId: brainId,
          name,
        })),
      });
    }
  } catch (error) {
    console.error("Interview product promotion failed:", error);
  }
}
