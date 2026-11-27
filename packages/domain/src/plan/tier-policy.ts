// ─── Recommendation tier policy ────────────────────────────────────────────
// Tier (what kind of action) determines the approval workflow; role gates
// (who can approve) are enforced at the API layer against OrganizationRole.

export type RecTier = "draft" | "publish" | "restricted" | "financial";

export type ApprovalWorkflowKind = "INTERNAL" | "AGENCY";

const TIER_SET: ReadonlySet<string> = new Set(["draft", "publish", "restricted", "financial"]);

export function normalizeTier(t: unknown): RecTier {
  if (typeof t === "string" && TIER_SET.has(t.toLowerCase())) {
    return t.toLowerCase() as RecTier;
  }
  return "draft";
}

/** Derive the tier from an existing recommendation row (no schema migration needed to read). */
export function tierForRecommendation(rec: {
  category?: string | null;
  action?: string | null;
  title?: string | null;
  tier?: string | null;
}): RecTier {
  if (rec.tier) return normalizeTier(rec.tier);
  if (rec.category === "BUDGET" || (rec.title && /budget|spend|\$\d|pause.*campaign/i.test(rec.title))) {
    return "financial";
  }
  if (rec.action === "GENERATE") return "draft";
  return "publish";
}

/** Financial + publish ride the AGENCY workflow (manager + optional client); drafts stay INTERNAL. */
export function workflowForTier(tier: RecTier): ApprovalWorkflowKind {
  return tier === "draft" ? "INTERNAL" : "AGENCY";
}

/** Minimum org roles that may approve each tier. Enforced in the route. */
export const TIER_APPROVER_ROLES: Record<RecTier, string[]> = {
  draft: ["OWNER", "ADMIN", "MEMBER"],
  publish: ["OWNER", "ADMIN", "MEMBER"],
  restricted: ["OWNER", "ADMIN"],
  financial: ["OWNER", "ADMIN"],
};

export function canApproveTier(role: string | undefined, tier: RecTier): boolean {
  if (!role) return false;
  return (TIER_APPROVER_ROLES[tier] ?? []).includes(role.toUpperCase());
}
