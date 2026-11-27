/**
 * MVP feature flags and route classification.
 *
 * This module is deliberately dependency-free: it is imported by Edge
 * middleware, server components, and client components. Do not import Prisma,
 * Node built-ins, or anything else here.
 *
 * Two layers:
 *   1. `flags` — what a group of features is called and whether it is on.
 *   2. `MVP_ALLOWED_ROUTES` / `MVP_GATED_ROUTES` — the actual route table.
 *
 * The runtime gate is default-deny: a route that is neither explicitly allowed
 * nor explicitly gated is hidden. `scripts/check-mvp-routes.ts` fails CI when a
 * route folder has no classification, so new pages are a conscious decision
 * rather than an accidental leak.
 *
 * Env override (optional): `FEATURES=askAi,tasks` or `FEATURES=all`. Set
 * `NEXT_PUBLIC_FEATURES` too if client components need the override — Next
 * only inlines NEXT_PUBLIC_* into the browser bundle.
 */

const DEFAULT_FLAGS = {
  // Core MVP
  onboarding: true,
  businessBrain: true,
  contentStudio: true,
  socialAccounts: true,
  scheduler: true,
  published: true,
  aiAgents: true,
  automations: true,

  /**
   * Hidden dependency, not a nav item. `/api/content` returns 409 unless the
   * workspace has an APPROVED marketing strategy, and onboarding does not
   * create one. Hiding `/strategy` outright would leave Content Studio unable
   * to generate for every new workspace. The route stays reachable from the
   * Content Studio card; it is excluded from the sidebar and search below.
   * Flip to `false` only after onboarding (or a seed) creates a strategy.
   */
  strategySetup: true,

  // Gated features
  contentCalendar: true,
  meta: true,
  linkedinPage: true,
  failedRetry: true,
  socialInbox: false,
  askAi: false,
  tasks: false,
  recommendations: true,
  agentActivity: true,
  automationHealth: false,
  reports: true,
  billing: false,
  crm: false,
  admin: false,

  // Feature behaviour flags
  aiMetering: false,
} as const;

export type FlagKey = keyof typeof DEFAULT_FLAGS;

const runtimeFlags: Record<FlagKey, boolean> = { ...DEFAULT_FLAGS };

function readEnvOverride(): string | undefined {
  try {
    // Direct property access keeps Next's NEXT_PUBLIC_* inlining working in the
    // client bundle. The try/catch covers environments without `process`.
    return process.env.NEXT_PUBLIC_FEATURES ?? process.env.FEATURES;
  } catch {
    return undefined;
  }
}

function applyEnvOverrides(): void {
  const raw = readEnvOverride();
  if (!raw) return;

  const tokens = raw
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean);

  if (tokens.includes("all")) {
    for (const key of Object.keys(runtimeFlags) as FlagKey[]) runtimeFlags[key] = true;
    return;
  }

  for (const token of tokens) {
    const [name, value] = token.split("=");
    if (!(name in runtimeFlags)) continue;
    runtimeFlags[name as FlagKey] = value === undefined ? true : value !== "false";
  }
}

applyEnvOverrides();

export const flags: Readonly<Record<FlagKey, boolean>> = runtimeFlags;

export function isEnabled(flag: FlagKey): boolean {
  return runtimeFlags[flag];
}

/* ─── Route table ────────────────────────────────────────────────────────── */

export interface AllowedRoute {
  prefix: string;
  flag?: FlagKey;
  /** False for dependency routes that must stay reachable without a nav link. */
  nav: boolean;
}

/**
 * MVP surfaces. Keep this list deliberately small; everything absent is hidden.
 */
export const MVP_ALLOWED_ROUTES: AllowedRoute[] = [
  { prefix: "/home", nav: true },
  { prefix: "/business-brain", flag: "businessBrain", nav: true },
  { prefix: "/knowledge", flag: "businessBrain", nav: true },
  { prefix: "/personas", flag: "businessBrain", nav: true },
  { prefix: "/content", flag: "contentStudio", nav: true },
  { prefix: "/media/image", flag: "contentStudio", nav: true },
  { prefix: "/social-accounts", flag: "socialAccounts", nav: true },
  { prefix: "/scheduler", flag: "scheduler", nav: true },
  { prefix: "/published", flag: "published", nav: true },
  { prefix: "/agents", flag: "aiAgents", nav: true },
  { prefix: "/automations", flag: "automations", nav: true },
  { prefix: "/settings", nav: true },
  { prefix: "/ai-usage", nav: true },

  // Reachable from Content Studio, intentionally absent from nav/search.
  { prefix: "/strategy", flag: "strategySetup", nav: true },

  // Hackathon demo surfaces
  { prefix: "/approvals", nav: true },
  { prefix: "/intelligence", flag: "recommendations", nav: true },
  { prefix: "/analytics", flag: "reports", nav: true },
  { prefix: "/trends", flag: "reports", nav: true },
  { prefix: "/reports", flag: "reports", nav: true },
  { prefix: "/research", nav: true },
  { prefix: "/scanner", nav: true },
  { prefix: "/content-calendar", flag: "contentCalendar", nav: true },
  { prefix: "/media/video", flag: "contentStudio", nav: true },
  { prefix: "/meta", flag: "meta", nav: true },
  { prefix: "/linkedin", flag: "linkedinPage", nav: true },
  { prefix: "/failed", flag: "failedRetry", nav: true },
];

/**
 * Explicitly hidden routes. Nested denies win over broader allows, which is how
 * `/agents/activity` stays hidden even though `/agents` is allowed.
 *
 * The runtime treats anything unlisted as hidden too; this list exists so the
 * intent is readable and so the CI guard can distinguish "known hidden" from
 * "someone forgot to classify".
 */
export const MVP_GATED_ROUTES: string[] = [
  // Command center
  "/overview",
  "/dashboard",
  "/alerts",
  "/activity",

  // Intelligence and reports
  "/exec",

  // Strategy (only the setup page itself is allowed)
  "/strategy/customer",
  "/positioning",
  "/branding",
  "/funnels",
  "/channels",
  "/budget",
  "/execution-plan",

  // Campaigns
  "/campaigns",
  "/calendar",
  "/experiments",

  // Remaining Create surfaces
  "/content-factory",
  "/landing-pages",
  "/creative-library",

  // Remaining Publish surfaces
  "/inbox",

  // Ads
  "/ads",
  "/google-ads",

  // CRM
  "/crm",
  "/settings/plans",
  "/reports/ads",
  "/leads",

  // Remaining AI surfaces
  "/ask",
  "/tasks",
  "/automation-health",

  // Agency and admin
  "/agency",
  "/admin",
];

function normalize(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isGatedRoute(pathname: string): boolean {
  const path = normalize(pathname);
  return MVP_GATED_ROUTES.some((prefix) => matchesPrefix(path, prefix));
}

export type RouteClassification = "allowed" | "gated" | "unclassified";

/**
 * Classification ignores flag values on purpose: the CI guard asks whether a
 * route was classified at all, not whether it is currently switched on.
 */
export function classifyRoute(pathname: string): RouteClassification {
  const path = normalize(pathname);
  if (MVP_GATED_ROUTES.some((prefix) => matchesPrefix(path, prefix))) return "gated";
  if (MVP_ALLOWED_ROUTES.some((route) => matchesPrefix(path, route.prefix))) return "allowed";
  return "unclassified";
}

/**
 * True when the path is part of the MVP surface and its flag is on.
 * Default-deny: unknown paths return false.
 */
export function isRouteAllowed(pathname: string): boolean {
  const path = normalize(pathname);
  if (isGatedRoute(path)) return false;

  const allowed = MVP_ALLOWED_ROUTES.find((route) => matchesPrefix(path, route.prefix));
  if (!allowed) return false;
  return allowed.flag ? isEnabled(allowed.flag) : true;
}

/** True when a link should appear in the sidebar or command palette. */
export function isNavVisible(href: string): boolean {
  const path = normalize(href);
  const allowed = MVP_ALLOWED_ROUTES.find((route) => matchesPrefix(path, route.prefix));
  return Boolean(allowed?.nav) && isRouteAllowed(path);
}

/* ─── Social providers ───────────────────────────────────────────────────── */

/** Platforms the MVP can create. Listing still shows legacy rows of any kind. */
export const ENABLED_SOCIAL_PLATFORMS = ["LINKEDIN", "YOUTUBE", "FACEBOOK", "INSTAGRAM"] as const;

/** OAuth providers the MVP can start. Everything else is rejected server-side. */
export const ENABLED_OAUTH_PROVIDERS = ["linkedin", "youtube", "meta"] as const;

export function isPlatformEnabled(platform: string): boolean {
  return (ENABLED_SOCIAL_PLATFORMS as readonly string[]).includes(platform);
}

export function isOAuthProviderEnabled(provider: string): boolean {
  return (ENABLED_OAUTH_PROVIDERS as readonly string[]).includes(provider);
}

/* ─── Hackathon demo: backend of hidden features is closed ────────────────── */

/** API prefixes closed for the demo (CRM, leads, ads, billing, inbox, agency, admin). */
export const HACKATHON_BLOCKED_API_PREFIXES: string[] = [
  "/api/crm",
  "/api/leads",
  "/api/ads",
  "/api/billing",
  "/api/webhooks/creem",
  "/api/inbox",
  "/api/agency",
  "/api/admin",
];

/** Exact API paths kept OPEN because an allowed (IN) page calls them. */
export const HACKATHON_OPEN_API_PATHS: string[] = [
  "/api/ads/performance",
  "/api/ads/budget-optimizer",
  "/api/ads/campaigns",
  "/api/ads/fatigue",
  "/api/ads/anomalies",
  "/api/crm/revenue",
  "/api/billing/topup",
];

export function isApiBlocked(pathname: string): boolean {
  const path = normalize(pathname);
  if (HACKATHON_OPEN_API_PATHS.includes(path)) return false;
  return HACKATHON_BLOCKED_API_PREFIXES.some((prefix) => matchesPrefix(path, prefix));
}
