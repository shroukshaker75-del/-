/**
 * Shared workspace-aware money/date formatters (Phase B/C of F-005).
 *
 * Server + client safe: pure functions only — no prisma, no React, no
 * "use client" directive — so dashboard client components AND server routes
 * can share one implementation (same split as org-constants.ts).
 *
 * Fail-OPEN contract (mirrors workspace-prefs.ts): an unreadable or unknown
 * preference must never break a caller. Every function is total — it never
 * throws and never returns a blank string:
 *   - unknown currency  → USD formatting (today's behaviour everywhere)
 *   - unknown timezone  → browser/server-default rendering (today's behaviour)
 *   - null/NaN money    → "—" (the glyph every surface already uses)
 *   - invalid date      → "—"
 *
 * Locale stays en-US: the settings API normalises language to "English (US)"
 * (app/api/settings/route.ts), so only the currency CODE and the IANA
 * timezone vary. dateFmt/numberFmt labels are intentionally NOT mapped to
 * Intl options here — that mapping would be guesswork against free-text
 * labels and is deferred until the labels become structured values.
 *
 * EXCLUSIONS (correctness-critical, must NOT adopt these helpers):
 *   - Stripe plan currency (app/api/billing/plan/route.ts formatPrice) — the
 *     plan's own currency, independent of the workspace Operating Currency.
 *   - spend-guard UTC reset boundaries (lib/spend-guard.ts) and ad-snapshot
 *     UTC day boundaries (lib/ads-features.ts) — rate-limit / accounting
 *     boundaries must stay UTC; only DISPLAY honours Timezone Base.
 *   - Per-business currency (BusinessProfile.currency) — a separate data
 *     model with its own write path; precedence vs Operating Currency is a
 *     product decision, not a formatting call.
 */

export const FALLBACK_CURRENCY_CODE = "USD";

/**
 * Client-safe copies of the settings-page pref labels these formatters read.
 * Canonical source is DEFAULT_WORKSPACE_PREFS in ./workspace-prefs (which a
 * client bundle must NOT import — it pulls in prisma). workspace-prefs.test.ts
 * pins the canonical values; workspace-format.test.ts pins THESE to the same
 * strings so a drift in either place fails loudly.
 */
export const DEFAULT_CURRENCY_PREF = "USD ($) United States Dollar";
export const DEFAULT_TIMEZONE_PREF = "(GMT-08:00) Pacific Time (US & Canada)";

/** Exact map of the closed Timezone Base option set → IANA names. */
const TIMEZONE_BY_LABEL: Record<string, string> = {
  "(GMT-08:00) Pacific Time (US & Canada)": "America/Los_Angeles",
  "(GMT-05:00) Eastern Time (US & Canada)": "America/New_York",
  "(GMT+00:00) UTC Universal": "UTC",
};

/**
 * Leading ISO-4217 code from an Operating Currency label
 * ("EUR (€) Eurozone" → "EUR"). Anything unparseable or not a real ISO
 * currency fails open to USD. Never throws.
 *
 * Two-stage validation: `Intl.supportedValuesOf("currency")` rejects
 * well-formed-but-fictional codes (some ICU builds accept ANY 3 letters at
 * construction time and render "ZZZ 1.00"), with the constructor try/catch
 * as the fallback for runtimes without supportedValuesOf.
 */
let KNOWN_CODES: Set<string> | null | undefined;
function knownCurrencyCodes(): Set<string> | null {
  if (KNOWN_CODES !== undefined) return KNOWN_CODES;
  try {
    const sv = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    KNOWN_CODES = typeof sv === "function" ? new Set(sv.call(Intl, "currency")) : null;
  } catch {
    KNOWN_CODES = null;
  }
  return KNOWN_CODES;
}

export function workspaceCurrencyCode(raw: unknown): string {
  if (typeof raw !== "string") return FALLBACK_CURRENCY_CODE;
  const match = raw.match(/^([A-Za-z]{3})\b/);
  if (!match) return FALLBACK_CURRENCY_CODE;
  const code = match[1].toUpperCase();
  const known = knownCurrencyCodes();
  if (known && !known.has(code)) return FALLBACK_CURRENCY_CODE;
  try {
    // Belt-and-braces for runtimes without supportedValuesOf.
    new Intl.NumberFormat("en-US", { style: "currency", currency: code });
    return code;
  } catch {
    return FALLBACK_CURRENCY_CODE;
  }
}

export interface WorkspaceMoneyOpts {
  /** Fraction digits in non-compact mode. Defaults to 2. */
  digits?: number;
  /** Compact (12.4K) at/above 1,000, mirroring campaigns fmtMoney. Default true. */
  compact?: boolean;
}

/**
 * Workspace-currency money figure. Null/undefined/NaN → "—" (the glyph every
 * surface already renders for missing money). Intl failure → USD rendering.
 * Never throws, never blank.
 */
export function formatWorkspaceMoney(
  value: number | null | undefined,
  currencyPref: unknown,
  opts: WorkspaceMoneyOpts = {},
): string {
  if (value === null || value === undefined || typeof value !== "number" || !Number.isFinite(value)) return "—";
  const { digits = 2, compact = true } = opts;
  const useCompact = compact && Math.abs(value) >= 1000;
  const render = (code: string): string =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      notation: useCompact ? "compact" : "standard",
      minimumFractionDigits: useCompact ? 1 : digits,
      maximumFractionDigits: useCompact ? 1 : digits,
    }).format(value);
  try {
    return render(workspaceCurrencyCode(currencyPref));
  } catch {
    // workspaceCurrencyCode already fail-opens, so this is belt-and-braces
    // against exotic Intl implementations: never let a label break a page.
    try {
      return render(FALLBACK_CURRENCY_CODE);
    } catch {
      return "—";
    }
  }
}

/**
 * IANA timezone for a Timezone Base label, or undefined when unknown —
 * callers then render exactly as they do today (browser/server default).
 * Never throws.
 */
export function workspaceTimeZone(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  return TIMEZONE_BY_LABEL[raw];
}

export interface WorkspaceDateOpts {
  /** Date only (agents "Last fired" style). Default false. */
  dateOnly?: boolean;
}

/**
 * Workspace-timezone date rendering for DISPLAY surfaces (reports
 * generatedAt, scheduler dispatch, agent last-run). Invalid/missing input →
 * "—". Unknown timezone → today's browser/server-default rendering.
 * Never throws, never blank.
 */
export function formatWorkspaceDateTime(
  input: string | number | Date | null | undefined,
  tzPref: unknown,
  opts: WorkspaceDateOpts = {},
): string {
  if (input === null || input === undefined) return "—";
  let date: Date;
  try {
    date = input instanceof Date ? input : new Date(input);
  } catch {
    return "—";
  }
  if (Number.isNaN(date.getTime())) return "—";
  const { dateOnly = false } = opts;
  const failOpen = (): string => {
    try {
      return dateOnly ? date.toLocaleDateString() : date.toLocaleString();
    } catch {
      return "—";
    }
  };
  try {
    const timeZone = workspaceTimeZone(tzPref);
    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      ...(dateOnly ? {} : { hour: "numeric", minute: "2-digit" as const }),
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return failOpen();
  }
}
