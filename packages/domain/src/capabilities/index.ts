import {
  CapabilitySchema,
  WORKFLOW_EVENTS,
  WorkflowDraftSchema,
  type CapabilityDef,
} from "./types";
import {
  CAPABILITIES,
  CAPABILITY_CONFIG_SCHEMAS,
  GOAL_PRESETS,
} from "./registry";

export * from "./types";
export { CAPABILITIES, CAPABILITY_CONFIG_SCHEMAS, GOAL_PRESETS };

export function getCapability(id: string): CapabilityDef | undefined {
  return CAPABILITIES.find((c) => c.id === id);
}

export function liveCapabilities(): CapabilityDef[] {
  return CAPABILITIES.filter((c) => c.status === "live");
}

export function capabilitiesByCategory(category: CapabilityDef["category"]): CapabilityDef[] {
  return CAPABILITIES.filter((c) => c.category === category);
}

/** Validate one step's config against its capability schema. Returns issues or null. */
export function validateStepConfig(
  capabilityId: string,
  config: unknown,
): { issues: string[] } | null {
  const cap = getCapability(capabilityId);
  if (!cap) return { issues: [`Unknown capability "${capabilityId}".`] };
  if (cap.status !== "live") {
    return {
      issues: [
        `"${cap.name}" is ${cap.status}${cap.statusNote ? ` — ${cap.statusNote}` : ""}.`,
      ],
    };
  }
  const schema = CAPABILITY_CONFIG_SCHEMAS[capabilityId];
  if (!schema) return null;
  const parsed = schema.safeParse(config ?? {});
  if (parsed.success) return null;
  return {
    issues: parsed.error.issues.map((i) => `${i.path.join(".") || "config"}: ${i.message}`),
  };
}

export interface DraftValidation {
  ok: boolean;
  blockers: string[];
  warnings: string[];
}

/** Static validation shared by the builder, Ask AI proposals, and the API. */
export function validateDraft(draft: unknown): DraftValidation {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const parsed = WorkflowDraftSchema.safeParse(draft);
  if (!parsed.success) {
    return {
      ok: false,
      blockers: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      warnings,
    };
  }
  const { steps, trigger } = parsed.data;
  const ids = new Set<string>();
  for (const step of steps) {
    if (ids.has(step.id)) blockers.push(`Duplicate step id "${step.id}".`);
    ids.add(step.id);
    const result = validateStepConfig(step.capabilityId, step.config);
    if (result) blockers.push(`Step "${step.id}": ${result.issues.join("; ")}`);
    const cap = getCapability(step.capabilityId);
    if (cap) {
      for (const other of steps) {
        if (other.id !== step.id && cap.incompatibleWith.includes(other.capabilityId)) {
          blockers.push(`"${cap.name}" cannot be combined with "${other.capabilityId}".`);
        }
      }
      for (const dep of cap.autoInclude) {
        if (!steps.some((s) => s.capabilityId === dep)) {
          warnings.push(`"${cap.name}" usually needs "${dep}" — it was not selected.`);
        }
      }
    }
    if (step.approvalRequired && !steps.some((s) => s.capabilityId === "approvals.request")) {
      warnings.push(`Step "${step.id}" requires approval but no approval gate step is configured.`);
    }
  }
  if (trigger.kind === "event") {
    if (!trigger.event || !(WORKFLOW_EVENTS as readonly string[]).includes(trigger.event)) {
      blockers.push(`Unknown event trigger "${trigger.event ?? "—"}".`);
    }
  }
  if (trigger.kind === "custom-dates" && (!trigger.dates || trigger.dates.length === 0)) {
    blockers.push("Custom schedule needs at least one date.");
  }
  // Every schema parse above already ran; CapabilitySchema spot-check keeps the
  // registry honest if entries are ever built dynamically.
  for (const cap of CAPABILITIES) CapabilitySchema.parse(cap);
  return { ok: blockers.length === 0, blockers, warnings };
}
