import { prisma } from "@ai-marketing-os/db";

// ─── Workspace localization prefs, server-side ──────────────────────────────
// Reads the Settings → General preferences (timezone, currency, fiscal,
// dateFmt, numberFmt) from the SAME organization.settings JSON the settings
// page round-trips (see app/api/settings/route.ts readPreferences and
// app/(dashboard)/settings/page.tsx DEFAULTS + str() fallback). Cached
// briefly: prefs sit in the path of money/date/fiscal formatting calls, and a
// stale label for 60s costs nothing next to a query per format. Fails OPEN
// (documented defaults) on a database error — an unreadable preference must
// never break a caller. No consumer adopts this yet (Phase A foundation for
// F-005 phases B/C/D); the settings page keeps its own DEFAULTS copy.

export interface WorkspacePrefs {
  timezone: string;
  currency: string;
  fiscal: string;
  dateFmt: string;
  numberFmt: string;
}

/** Documented defaults — identical to the settings page DEFAULTS. */
export const DEFAULT_WORKSPACE_PREFS: WorkspacePrefs = {
  timezone: "(GMT-08:00) Pacific Time (US & Canada)",
  currency: "USD ($) United States Dollar",
  fiscal: "January (Calendar Year)",
  dateFmt: "YYYY-MM-DD (ISO 8601)",
  numberFmt: "1,234,567.89 (Standard)",
};

const PREFS_TTL_MS = 60_000;
const prefsCache = new Map<string, { until: number; value: WorkspacePrefs }>();

/**
 * Pure reader: same fallback semantics as the settings page `str(v, fallback)`
 * — a non-empty string wins, anything else (missing, empty, wrong type) falls
 * back to the documented default. Exported for unit tests and for callers
 * that already hold a settings object.
 */
export function readPrefs(raw: unknown): WorkspacePrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_WORKSPACE_PREFS };
  const prefs = raw as Record<string, unknown>;
  const str = (v: unknown, fallback: string) => (typeof v === "string" && v ? v : fallback);
  return {
    timezone: str(prefs.timezone, DEFAULT_WORKSPACE_PREFS.timezone),
    currency: str(prefs.currency, DEFAULT_WORKSPACE_PREFS.currency),
    fiscal: str(prefs.fiscal, DEFAULT_WORKSPACE_PREFS.fiscal),
    dateFmt: str(prefs.dateFmt, DEFAULT_WORKSPACE_PREFS.dateFmt),
    numberFmt: str(prefs.numberFmt, DEFAULT_WORKSPACE_PREFS.numberFmt),
  };
}

export async function getWorkspacePrefs(organizationId: string): Promise<WorkspacePrefs> {
  const cached = prefsCache.get(organizationId);
  if (cached && cached.until > Date.now()) return cached.value;
  let value: WorkspacePrefs = { ...DEFAULT_WORKSPACE_PREFS };
  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    value = readPrefs(org?.settings);
  } catch (error) {
    console.error("[workspace-prefs] settings lookup failed:", error);
  }
  prefsCache.set(organizationId, { until: Date.now() + PREFS_TTL_MS, value });
  return value;
}

/** Test seam + used after a settings save. */
export function clearWorkspacePrefsCache(organizationId?: string): void {
  if (organizationId) prefsCache.delete(organizationId);
  else prefsCache.clear();
}
