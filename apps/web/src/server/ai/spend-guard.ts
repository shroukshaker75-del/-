import { prisma } from "@ai-marketing-os/db";

// ─── Server-side spend guardrails ─────────────────────────────────────────────
// The /ai-usage page has always shown dailyCap/monthlyCap as switches. They
// were `useState(true)`: pure client decoration that persisted nowhere,
// controlled nothing, and read as a safety control the operator believed was
// active. A spend cap that can be turned off by reloading the page is not a
// spend cap.
//
// This moves enforcement to the only place that cannot be bypassed by a
// client — `getMeteredGateway`, which every web LLM call in the app must
// construct. A route that tries to skip it cannot reach a provider.
//
// Configuration is env-based, not client-based, because a client cannot be
// trusted to police its own spend:
//
//   AI_DAILY_TOKEN_CAP     total tokens per organization per UTC day
//   AI_MONTHLY_TOKEN_CAP   total tokens per organization per calendar month
//
// Unset or non-numeric means NO cap. That default is deliberate: switching a
// guardrail on by default in an environment that never configured one would
// break every AI feature in the app on day one, and a cap nobody asked for is
// an outage, not a safety feature.
//
// Scope note: this meters the web app's calls. Worker queues (research,
// scanner, analyst, repurpose, media…) bill against the same organizations and
// are NOT counted here, so a cap set this way is a floor on a tenant's true
// usage, not a ceiling on it. Closing that gap needs the cap to move into the
// shared `packages/ai` sink, which is the Phase 3 item in the report — not
// something to half-ship inside the web app.

/** Raised when an organization is over a configured cap. */
export class SpendCapExceededError extends Error {
  constructor(
    readonly scope: "daily" | "monthly",
    readonly cap: number,
    readonly used: number,
  ) {
    super(
      scope === "daily"
        ? `Daily AI token cap reached (${used.toLocaleString()} of ${cap.toLocaleString()} used). Generation is paused until the cap resets.`
        : `Monthly AI token cap reached (${used.toLocaleString()} of ${cap.toLocaleString()} used). Generation is paused until the cap resets.`,
    );
    this.name = "SpendCapExceededError";
  }
}

/**
 * The configured caps, or `null` for each scope that has none.
 *
 * Exported separately from the enforcement so the parsing rules are unit
 * tested without a database — "is a cap configured?" is the single most
 * consequential branch in this file, because getting it wrong either silently
 * disables the guardrail or blocks every AI feature in the app.
 */
export function spendCapsFromEnv(
  env: Record<string, string | undefined> = process.env,
): { dailyCap: number | null; monthlyCap: number | null } {
  const read = (name: string): number | null => {
    const raw = env[name]?.trim();
    if (!raw) return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Math.floor(parsed);
  };
  return { dailyCap: read("AI_DAILY_TOKEN_CAP"), monthlyCap: read("AI_MONTHLY_TOKEN_CAP") };
}

/** Start of the current UTC day — the daily cap's reset boundary. */
function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Start of the current calendar month in UTC. */
function startOfUtcMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Cached usage totals per organization.
 *
 * Without this, every `getMeteredGateway` call would add a SUM query to the
 * request path — turning a cost control into a latency and load regression,
 * which is the usual way a spend guard gets removed. The TTL is short enough
 * that the cap is still enforced promptly and long enough that a page with
 * twenty AI buttons costs one aggregate query rather than twenty.
 */
const TOTALS_TTL_MS = 30_000;
const totalsCache = new Map<string, { at: number; daily: number; monthly: number }>();

export interface SpendStatus {
  dailyCap: number | null;
  monthlyCap: number | null;
  usedToday: number;
  usedThisMonth: number;
  /** True when any configured cap is already exceeded. */
  blocked: boolean;
}

/**
 * Current usage against the configured caps, for the request path.
 *
 * Never throws: a guardrail that takes down generation when its own database
 * query fails would convert a metering outage into an AI outage. If the totals
 * cannot be read the call is allowed and the failure is logged.
 */
export async function checkSpendCaps(organizationId: string): Promise<SpendStatus> {
  const { dailyCap, monthlyCap } = spendCapsFromEnv();

  const cached = totalsCache.get(organizationId);
  if (cached && Date.now() - cached.at < TOTALS_TTL_MS) {
    return status(dailyCap, monthlyCap, cached.daily, cached.monthly);
  }

  try {
    const monthStart = startOfUtcMonth(new Date());
    // One aggregate covering both windows: the day is contained in the month,
    // so a single monthly SUM plus a per-row createdAt filter would work, but
    // two grouped sums stay readable and the day boundary is then explicit.
    const [day, month] = await Promise.all([
      prisma.aiUsage.aggregate({
        where: { organizationId, createdAt: { gte: startOfUtcDay(new Date()) } },
        _sum: { totalTokens: true },
      }),
      prisma.aiUsage.aggregate({
        where: { organizationId, createdAt: { gte: monthStart } },
        _sum: { totalTokens: true },
      }),
    ]);
    const daily = day._sum.totalTokens ?? 0;
    const monthly = month._sum.totalTokens ?? 0;
    totalsCache.set(organizationId, { at: Date.now(), daily, monthly });
    return status(dailyCap, monthlyCap, daily, monthly);
  } catch (error) {
    console.error("[spend-guard] usage lookup failed — allowing the call:", error);
    return status(dailyCap, monthlyCap, 0, 0);
  }
}

function status(
  dailyCap: number | null,
  monthlyCap: number | null,
  usedToday: number,
  usedThisMonth: number,
): SpendStatus {
  return {
    dailyCap,
    monthlyCap,
    usedToday,
    usedThisMonth,
    blocked:
      (dailyCap !== null && usedToday >= dailyCap) ||
      (monthlyCap !== null && usedThisMonth >= monthlyCap),
  };
}

/**
 * Throws `SpendCapExceededError` when the organization is over a cap.
 * A no-op unless a cap is configured.
 */
export async function assertWithinSpendCaps(organizationId: string): Promise<void> {
  const { dailyCap, monthlyCap, usedToday, usedThisMonth } = await checkSpendCaps(organizationId);
  if (dailyCap !== null && usedToday >= dailyCap) {
    throw new SpendCapExceededError("daily", dailyCap, usedToday);
  }
  if (monthlyCap !== null && usedThisMonth >= monthlyCap) {
    throw new SpendCapExceededError("monthly", monthlyCap, usedThisMonth);
  }
}

/** Drop cached totals for an org — call after any flow that adds usage. */
export function invalidateSpendTotals(organizationId: string): void {
  totalsCache.delete(organizationId);
}

/**
 * True when a spend cap refused this call, including when a domain engine
 * wrapped it.
 *
 * The engines are provider-agnostic and live in `packages/domain`, which does
 * not depend on this app's guardrail, so `runPersonaGeneration` re-throws a
 * `PersonaError` whose `cause` is the original refusal rather than importing
 * the type to re-raise it. Walking `cause` is what makes that wrapping safe:
 * without it a cap refusal reaches the route as "Persona generation failed:
 * Daily AI token cap reached..." and is classified as a generic failure, so
 * the UI would invite a retry that is guaranteed to be refused again.
 *
 * Depth-bounded because `cause` chains are arbitrary data in general; three
 * links is deeper than any real wrapper stack here.
 */
export function isSpendCapError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current != null; depth++) {
    if (current instanceof SpendCapExceededError) return true;
    if (typeof current !== "object") return false;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}