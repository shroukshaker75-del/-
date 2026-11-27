import { prisma } from "@ai-marketing-os/db";
import {
  validateDraft,
  getCapability,
  WORKFLOW_EVENTS,
  type WorkflowDraft,
  type WorkflowTrigger,
} from "@ai-marketing-os/domain";
import { requireActiveSocialAccounts } from "@/features/publishing/server/accounts";
import { creditCostForFeature } from "@ai-marketing-os/domain";
import { getCreditBalance } from "@/server/ai/credits";

// ─── Shared workflow backend (API routes + builder validation) ─────────────

export interface LiveCheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  href?: string;
}

export async function loadWorkflow(organizationId: string, id: string) {
  return prisma.workflow.findFirst({
    where: { id, organizationId },
    include: { _count: { select: { runs: true } } },
  });
}

export function definitionOf(workflow: { name: string; goal?: string | null; trigger: unknown; steps: unknown }): WorkflowDraft {
  return {
    name: workflow.name,
    goal: (workflow.goal ?? "") as string,
    trigger: workflow.trigger as WorkflowDraft["trigger"],
    steps: workflow.steps as WorkflowDraft["steps"],
  };
}

/** Hourly/daily/weekly/monthly pacing from a slot; null when CUSTOM is exhausted. */
export function nextRunAfter(trigger: WorkflowTrigger, from: Date): Date | null {
  const t = from.getTime();
  switch (trigger.kind) {
    case "hourly":
      return new Date(t + 3600_000);
    case "daily":
      return new Date(t + 86_400_000);
    case "weekly":
      return new Date(t + 7 * 86_400_000);
    case "monthly": {
      const d = new Date(from);
      d.setMonth(d.getMonth() + 1);
      return d;
    }
    case "custom-dates": {
      const upcoming = (trigger.dates ?? [])
        .map((d) => new Date(d).getTime())
        .filter((x) => !Number.isNaN(x) && x > t)
        .sort((a, b) => a - b);
      return upcoming.length > 0 ? new Date(upcoming[0]) : null;
    }
    default:
      return null; // manual | once | event: no automatic next slot
  }
}

/** Sum of per-capability credit costs for one run (estimate for the balance check). */
export function estimateRunCredits(steps: WorkflowDraft["steps"]): number {
  let total = 0;
  for (const step of steps) {
    const feature = getCapability(step.capabilityId)?.creditsFeature;
    if (feature) total += creditCostForFeature(feature);
  }
  return total;
}

const DISPLAY_TO_CODE: Record<string, string> = {
  TikTok: "TIKTOK",
  Instagram: "INSTAGRAM",
  YouTube: "YOUTUBE",
  Facebook: "FACEBOOK",
  LinkedIn: "LINKEDIN",
  X: "X",
};

/**
 * Live checks against the real workspace: accounts, per-platform tokens,
 * config completeness, trigger config, credit balance. Never invents data.
 */
export async function liveValidate(
  organizationId: string,
  draft: WorkflowDraft,
): Promise<{ blockers: LiveCheck[]; warnings: LiveCheck[]; estimatedCredits: number }> {
  const blockers: LiveCheck[] = [];
  const warnings: LiveCheck[] = [];
  const steps = draft.steps;

  const needsSocial = steps.some((s) => {
    const cap = getCapability(s.capabilityId);
    return cap?.requires.some((r) => r.kind === "social-account" || r.kind === "platform-token");
  });

  if (needsSocial) {
    const gate = await requireActiveSocialAccounts(organizationId);
    if (gate) {
      blockers.push({
        key: "social-account",
        label: "Social account",
        ok: false,
        detail: "No ACTIVE social account connected.",
        href: "/social-accounts",
      });
    }
  }

  // Per-step platform tokens.
  for (const step of steps) {
    const cfg = (step.config ?? {}) as Record<string, unknown>;
    const platforms = Array.isArray(cfg.platforms) ? cfg.platforms.filter((p): p is string => typeof p === "string") : [];
    for (const display of platforms) {
      const code = DISPLAY_TO_CODE[display];
      if (!code) continue;
      const n = await prisma.socialAccount.count({
        where: { organizationId, status: "ACTIVE", platform: code as never, token: { not: null } },
      });
      if (n === 0) {
        blockers.push({
          key: `token-${step.id}-${code}`,
          label: `${display} token (step ${step.id})`,
          ok: false,
          detail: `No ACTIVE ${display} account with a stored token.`,
          href: "/social-accounts",
        });
      }
    }
    if (Array.isArray(cfg.accountIds) && cfg.accountIds.length > 0) {
      const ids = cfg.accountIds.filter((x): x is string => typeof x === "string");
      const matched = await prisma.socialAccount.count({
        where: { organizationId, status: "ACTIVE", id: { in: ids } },
      });
      if (matched !== ids.length) {
        blockers.push({
          key: `accounts-${step.id}`,
          label: `Selected accounts (step ${step.id})`,
          ok: false,
          detail: "One or more selected accounts are not connected.",
          href: "/social-accounts",
        });
      }
    }
  }

  if (draft.trigger.kind === "event" && !(WORKFLOW_EVENTS as readonly string[]).includes(draft.trigger.event ?? "")) {
    blockers.push({
      key: "trigger-event",
      label: "Event trigger",
      ok: false,
      detail: `Unknown event "${draft.trigger.event ?? "—"}".`,
    });
  }
  if (draft.trigger.kind === "custom-dates" && (!draft.trigger.dates || draft.trigger.dates.length === 0)) {
    blockers.push({
      key: "trigger-dates",
      label: "Custom dates",
      ok: false,
      detail: "Pick at least one date.",
    });
  }

  const estimatedCredits = estimateRunCredits(steps);
  if (estimatedCredits > 0) {
    const { balance } = await getCreditBalance(organizationId);
    if (balance < estimatedCredits) {
      blockers.push({
        key: "credits",
        label: "AI credits",
        ok: false,
        detail: `One run costs ~${estimatedCredits} credits, wallet holds ${balance}.`,
        href: "/settings/plans",
      });
    }
    if (draft.maxCreditsPerRun !== undefined && estimatedCredits > draft.maxCreditsPerRun) {
      warnings.push({
        key: "credit-cap",
        label: "Run credit cap",
        ok: true,
        detail: `Estimate ~${estimatedCredits} exceeds the cap ${draft.maxCreditsPerRun}.`,
      });
    }
  }

  if (draft.launchApprovalRequired) {
    warnings.push({
      key: "launch-approval",
      label: "Launch approval",
      ok: true,
      detail: "Activation will pause until a reviewer approves.",
    });
  }
  return { blockers, warnings, estimatedCredits };
}

/** Full validation: static registry checks + live workspace checks. */
export async function fullValidate(organizationId: string, draft: unknown) {
  const statik = validateDraft(draft);
  if (!statik.ok) {
    return { ok: false, blockers: statik.blockers.map((b) => ({ key: "schema", label: "Definition", ok: false, detail: b })), warnings: [], estimatedCredits: 0 };
  }
  const live = await liveValidate(organizationId, draft as WorkflowDraft);
  return {
    ok: live.blockers.length === 0,
    blockers: [...statik.blockers.map((b) => ({ key: "schema", label: "Definition", ok: false, detail: b })), ...live.blockers],
    warnings: [...statik.warnings.map((w) => ({ key: "schema-note", label: "Note", ok: true, detail: w })), ...live.warnings],
    estimatedCredits: live.estimatedCredits,
  };
}

export interface SimulatedStep {
  stepId: string;
  capabilityId: string;
  status: "would-run" | "would-fail" | "conditional" | "would-pause";
  detail: string;
}

/**
 * Simulated execution shared by dry-run routes: resolves every step in order
 * (config shapes, availability, from:-references, conditions, approval gates)
 * with zero side effects.
 */
export function simulateDraft(draft: WorkflowDraft): SimulatedStep[] {
  const simulated: SimulatedStep[] = [];
  const produced = new Map<string, string>();
  const OUTPUT_SEEDS: Record<string, string[]> = {
    "content.generate": ["assetId"],
    "video.generate": ["assetId"],
    "video.repurpose": ["assetId"],
    "image.generate": ["assetId"],
  };
  for (const step of draft.steps) {
    const cap = getCapability(step.capabilityId);
    if (!cap || cap.handler.kind === "unavailable") {
      simulated.push({
        stepId: step.id,
        capabilityId: step.capabilityId,
        status: "would-fail",
        detail: `"${step.capabilityId}" has no working implementation.`,
      });
      produced.set(step.id, "");
      continue;
    }
    const refs: string[] = [];
    if (cap.handler.kind === "http") {
      for (const v of Object.values(cap.handler.pathParams ?? {})) refs.push(v);
      for (const v of Object.values(cap.handler.body ?? {})) refs.push(v);
    }
    const missing = [
      ...new Set(
        refs
          .filter((r) => r.startsWith("from:"))
          .map((r) => r.slice("from:".length).split(".")[0] as string)
          .filter((sid) => !produced.has(sid) || produced.get(sid) === ""),
      ),
    ];
    if (missing.length > 0) {
      simulated.push({
        stepId: step.id,
        capabilityId: step.capabilityId,
        status: "would-fail",
        detail: `Needs output from missing step(s): ${missing.join(", ")}.`,
      });
      produced.set(step.id, "");
      continue;
    }
    if (step.condition) {
      simulated.push({
        stepId: step.id,
        capabilityId: step.capabilityId,
        status: "conditional",
        detail: `Runs only when "${step.condition}" holds at execution time.`,
      });
    } else if (step.approvalRequired) {
      simulated.push({
        stepId: step.id,
        capabilityId: step.capabilityId,
        status: "would-pause",
        detail: "Would pause for human approval, then continue.",
      });
    } else {
      simulated.push({
        stepId: step.id,
        capabilityId: step.capabilityId,
        status: "would-run",
        detail: cap.handler.kind === "http" ? `Would call ${cap.handler.path}.` : `Would run ${cap.handler.op}.`,
      });
    }
    produced.set(step.id, (OUTPUT_SEEDS[step.capabilityId] ?? ["ok"])[0]);
  }
  return simulated;
}
