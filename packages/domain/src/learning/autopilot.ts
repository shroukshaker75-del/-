// ─── Feature 58: AI autopilot levels ─────────────────────────────────────────
// Pure execution gate. A user picks a level (and, for AUTOPILOT, the limits)
// and every autonomous AI action is passed through this gate before the route
// applies it. Assistant = recommend only, Copilot = prepare + wait for human
// approval, Autopilot = execute strictly inside user-set limits.

export type AutopilotLevel = "ASSISTANT" | "COPILOT" | "AUTOPILOT";

export interface AutopilotLimits {
  /** Max percent the AI may raise a daily budget in one step. */
  maxDailyBudgetIncreasePct?: number;
  /** Hard cap on daily spend the AI may set. */
  maxDailySpend?: number;
  requireApprovalBeforePublish?: boolean;
  requireBrandCompliance?: boolean;
  /** Allowed action keys, e.g. increase_budget | publish_content | launch_ad. */
  allowedActions?: string[];
}

export interface AutopilotAction {
  action: string;
  /** New budget/spend amount (for increase_budget / launch_ad). */
  amount?: number;
  /** Current daily budget (to compute the increase pct). */
  currentBudget?: number;
  /** When Copilot: was this action already approved by a human? */
  approved?: boolean;
  entity?: string;
}

export interface GateDecision {
  allowed: boolean;
  level: AutopilotLevel | "ASSISTANT";
  reason: string;
  /** Who must act next. */
  needed?: "HUMAN_EXECUTES" | "HUMAN_APPROVAL" | "LIMIT" | "OK";
}

export const AUTOPILOT_KINDS = ["increase_budget", "publish_content", "launch_ad"] as const;

/** Human-readable limits summary — shown in the Autopilot UI. */
export function describeLimits(limits: AutopilotLimits | null | undefined): string[] {
  if (!limits) return [];
  const out: string[] = [];
  if (limits.maxDailyBudgetIncreasePct != null)
    out.push(`budget may rise at most ${limits.maxDailyBudgetIncreasePct}%/day`);
  if (limits.maxDailySpend != null) out.push(`daily spend capped at $${limits.maxDailySpend}`);
  if (limits.requireApprovalBeforePublish) out.push("publishing always requires approval");
  if (limits.requireBrandCompliance) out.push("brand compliance checked on every output");
  if (limits.allowedActions?.length) out.push(`allowed: ${limits.allowedActions.join(", ")}`);
  return out;
}

/**
 * Gate a single autonomous action. Deterministic per (level, limits, action).
 * enabled=false always collapses to ASSISTANT (recommend-only) so a disabled
 * autopilot can never run anything.
 */
export function applyAutopilotGate(
  levelInput: AutopilotLevel,
  enabled: boolean,
  limits: AutopilotLimits | null | undefined,
  action: AutopilotAction
): GateDecision {
  const level: AutopilotLevel = enabled ? levelInput : "ASSISTANT";

  if (level === "ASSISTANT") {
    return {
      allowed: false,
      level,
      reason: "Assistant mode: AI recommends, the operator executes.",
      needed: "HUMAN_EXECUTES",
    };
  }

  if (level === "COPILOT") {
    if (action.approved) {
      return {
        allowed: true,
        level,
        reason: `Copilot mode: operator already approved "${action.action}".`,
        needed: "OK",
      };
    }
    return {
      allowed: false,
      level,
      reason: `Copilot mode: "${action.action}" is prepared and awaiting operator approval.`,
      needed: "HUMAN_APPROVAL",
    };
  }

  // AUTOPILOT — every constraint must pass.
  const _reasons: string[] = [];
  const allowedKinds: string[] = limits?.allowedActions?.length ? limits.allowedActions : [...AUTOPILOT_KINDS];
  if (!allowedKinds.includes(action.action)) {
    return {
      allowed: false,
      level,
      reason: `Autopilot: "${action.action}" is outside the configured allowed actions.`,
      needed: "LIMIT",
    };
  }

  if (action.action === "increase_budget" || action.action === "launch_ad") {
    if (limits?.maxDailySpend != null && action.amount != null && action.amount > limits.maxDailySpend) {
      return {
        allowed: false,
        level,
        reason: `Autopilot: $${action.amount} exceeds the $${limits.maxDailySpend} daily spend cap.`,
        needed: "LIMIT",
      };
    }
    if (limits?.maxDailyBudgetIncreasePct != null && action.currentBudget && action.amount != null) {
      const pct = ((action.amount - action.currentBudget) / action.currentBudget) * 100;
      if (pct > limits.maxDailyBudgetIncreasePct) {
        return {
          allowed: false,
          level,
          reason: `Autopilot: ${Math.round(pct)}% budget increase exceeds the ${limits.maxDailyBudgetIncreasePct}%/day limit.`,
          needed: "LIMIT",
        };
      }
    }
  }

  if (action.action === "publish_content" && limits?.requireApprovalBeforePublish) {
    return {
      allowed: false,
      level,
      reason: "Autopilot: publishing requires approval (requireApprovalBeforePublish).",
      needed: "HUMAN_APPROVAL",
    };
  }

  return {
    allowed: true,
    level,
    reason: `Autopilot: "${action.action}" is within limits and executed automatically.`,
    needed: "OK",
  };
}