import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { clearWorkspacePrefsCache } from "@/features/workspace/server/preferences";

// GET /api/settings — workspace profile + preferences + real header stats.
// PATCH /api/settings — persist them. Body: { name?, slug?, preferences? }.
// Slug stays unique (409 on clash). Preferences are merged, never wiped.

export const runtime = "nodejs";

const WhiteLabelSchema = z
  .object({
    agencyName: z.string().max(120).optional(),
    tagline: z.string().max(200).optional(),
    domain: z.string().max(160).optional(),
    sender: z.string().max(160).optional(),
    replyTo: z.string().max(160).optional(),
    primary: z.string().max(20).optional(),
    secondary: z.string().max(20).optional(),
    typography: z.string().max(80).optional(),
    corners: z.string().max(80).optional(),
    surface: z.string().max(80).optional(),
    stealth: z.boolean().optional(),
    exposure: z
      .object({
        telemetry: z.boolean().optional(),
        reasoning: z.boolean().optional(),
        chatSync: z.boolean().optional(),
        invoicing: z.boolean().optional(),
      })
      .optional(),
  })
  .default({});

const AgencyInviteSchema = z.object({
  email: z.string().email().max(160),
  role: z.enum(["OWNER", "ADMIN", "MEMBER"]),
  invitedAt: z.string().optional(),
});

const PreferencesSchema = z
  .object({
    timezone: z.string().max(80).optional(),
    currency: z.string().max(80).optional(),
    fiscal: z.string().max(80).optional(),
    persona: z.string().max(200).optional(),
    units: z.string().max(80).optional(),
    supportEmail: z.string().email().max(160).optional().or(z.literal("")),
    brandMarkUrl: z.string().max(500).optional().or(z.literal("")),
    faviconUrl: z.string().max(500).optional().or(z.literal("")),
    language: z.string().max(80).optional(),
    dateFmt: z.string().max(80).optional(),
    numberFmt: z.string().max(80).optional(),
    alerts: z
      .object({
        briefing: z.boolean().optional(),
        churn: z.boolean().optional(),
        spike: z.boolean().optional(),
        sms: z.boolean().optional(),
      })
      .optional(),
    integrity: z.boolean().optional(),
    whiteLabel: WhiteLabelSchema.optional(),
    agencyInvites: z.array(AgencyInviteSchema).max(100).optional(),
  })
  .default({});

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug: lowercase letters, numbers, hyphens only.")
    .optional(),
  preferences: PreferencesSchema.optional(),
});

type Preferences = Record<string, unknown>;

function readPreferences(raw: unknown): Preferences {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Preferences) : {};
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, slug: true, logoUrl: true, settings: true },
  });
  if (!org) {
    return NextResponse.json({ error: "ORG_NOT_FOUND" }, { status: 404 });
  }

  const [products, mediaAssets, campaigns, socialAccounts] = await Promise.all([
    prisma.product.count({ where: { organizationId } }).catch(() => 0),
    prisma.mediaAsset.count({ where: { organizationId } }).catch(() => 0),
    prisma.campaign.count({ where: { organizationId } }).catch(() => 0),
    prisma.socialAccount.count({ where: { organizationId } }).catch(() => 0),
  ]);

  return NextResponse.json(
    {
      organization: { id: org.id, name: org.name, slug: org.slug, logoUrl: org.logoUrl },
      preferences: readPreferences(org.settings),
      stats: { products, mediaAssets, campaigns, socialAccounts },
    },
    { status: 200 },
  );
}

export async function PATCH(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = PatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, settings: true },
  });
  if (!org) {
    return NextResponse.json({ error: "ORG_NOT_FOUND" }, { status: 404 });
  }

  if (parsed.data.slug) {
    const clash = await prisma.organization.findFirst({
      where: { slug: parsed.data.slug, NOT: { id: organizationId } },
      select: { id: true },
    });
    if (clash) {
      return NextResponse.json(
        { error: "SLUG_TAKEN", message: "That workspace slug is already in use." },
        { status: 409 },
      );
    }
  }

  const merged: Preferences = {
    ...readPreferences(org.settings),
    ...(parsed.data.preferences ?? {}),
  };
  // Only English (US) is supported — normalize any stale non-US language
  // stored before the locale cull. The settings UI no longer offers a choice.
  merged.language = "English (US)";
  if (parsed.data.preferences?.alerts) {
    const prevAlerts = readPreferences(readPreferences(org.settings).alerts);
    merged.alerts = { ...prevAlerts, ...parsed.data.preferences.alerts };
  }
  if (parsed.data.preferences?.whiteLabel) {
    const prevWhiteLabel = readPreferences(readPreferences(org.settings).whiteLabel);
    const nextExposure = parsed.data.preferences.whiteLabel.exposure
      ? {
          ...readPreferences(prevWhiteLabel.exposure),
          ...parsed.data.preferences.whiteLabel.exposure,
        }
      : prevWhiteLabel.exposure;
    merged.whiteLabel = {
      ...prevWhiteLabel,
      ...parsed.data.preferences.whiteLabel,
      ...(nextExposure ? { exposure: nextExposure } : {}),
    };
  }

  try {
    const updated = await prisma.organization.update({
      where: { id: organizationId },
      data: {
        ...(parsed.data.name ? { name: parsed.data.name } : {}),
        ...(parsed.data.slug ? { slug: parsed.data.slug } : {}),
        settings: merged as unknown as Prisma.InputJsonValue,
      },
      select: { id: true, name: true, slug: true, logoUrl: true, settings: true },
    });
    // F-005 Phase B: prefs feed money/date surfaces via getWorkspacePrefs
    // (60s cache) — invalidate on save so the next format reads fresh values.
    clearWorkspacePrefsCache(organizationId);
    return NextResponse.json(
      {
        organization: { id: updated.id, name: updated.name, slug: updated.slug, logoUrl: updated.logoUrl },
        preferences: readPreferences(updated.settings),
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[settings] patch failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "SETTINGS_SAVE_FAILED" }, { status: 500 });
  }
}
