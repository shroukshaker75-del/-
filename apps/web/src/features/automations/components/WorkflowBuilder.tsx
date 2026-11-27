"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Clock3,
  Loader2,
  Rocket,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { z } from "zod";
import {
  CAPABILITIES,
  CAPABILITY_CONFIG_SCHEMAS,
  GOAL_PRESETS,
  WORKFLOW_EVENTS,
  getCapability,
  type WorkflowDraft,
} from "@ai-marketing-os/domain/capabilities";
import { getOrgId } from "@/features/workspace/hooks/selection";
import { cn } from "@/shared/utils";
import { PRESET_FALLBACK_ICON, PRESET_ICONS } from "./preset-icons";

const CLOSED_CATEGORIES = ["create", "publish", "analyze", "advertise", "engage", "organize", "integrate"] as const;

const TRIGGER_KINDS: { value: WorkflowDraft["trigger"]["kind"]; label: string }[] = [
  { value: "manual", label: "Only when I run it" },
  { value: "once", label: "Once, on a date" },
  { value: "hourly", label: "Every hour" },
  { value: "daily", label: "Every day" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
  { value: "custom-dates", label: "On specific dates" },
  { value: "event", label: "When something happens" },
];

const BUILDER_STEPS = [
  { n: 1, label: "Goal", hint: "What it should achieve" },
  { n: 2, label: "Services", hint: "The steps it runs" },
  { n: 3, label: "Configure", hint: "Details and schedule" },
  { n: 4, label: "Review", hint: "Test, then launch" },
] as const;

function authHeaders(json?: boolean): Record<string, string> {
  const h: Record<string, string> = { "x-organization-id": getOrgId() };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

export interface BuilderStep {
  clientId: string;
  capabilityId: string;
  config: Record<string, unknown>;
  condition?: string;
  approvalRequired?: boolean;
  attempts?: number;
  backoffMs?: number;
}

interface AccountRow {
  id: string;
  platform: string;
  username: string | null;
}

// ─── Generic zod form renderer (driven entirely by the registry) ─────────────

function unwrap(schema: z.ZodTypeAny): { inner: z.ZodTypeAny; optional: boolean } {
  let inner: z.ZodTypeAny | undefined = schema;
  let optional = false;
  // Guard the loop: schemas can come from a different zod copy in the bundle,
  // so `instanceof` is unreliable and a wrapper may lack `_def.innerType`.
  for (let depth = 0; depth < 6 && inner; depth += 1) {
    const def: { typeName?: string; innerType?: z.ZodTypeAny } | undefined = (
      inner as unknown as { _def?: { typeName?: string; innerType?: z.ZodTypeAny } }
    )._def;
    if (!def) break;
    const isOptional = inner instanceof z.ZodOptional || def.typeName === "ZodOptional";
    const isWrapped = isOptional || inner instanceof z.ZodDefault || def.typeName === "ZodDefault";
    if (!isWrapped) break;
    if (isOptional) optional = true;
    if (!def.innerType) break;
    inner = def.innerType;
  }
  return { inner: (inner ?? schema) as z.ZodTypeAny, optional };
}

function shapeOf(schema: z.ZodTypeAny | undefined): Record<string, z.ZodTypeAny> {
  if (!schema) return {};
  const def = (schema as unknown as { _def?: { shape?: unknown }; shape?: unknown })._def;
  const raw =
    typeof (def as { shape?: unknown })?.shape === "function"
      ? (def as { shape: () => unknown }).shape()
      : (def as { shape?: unknown })?.shape ?? (schema as unknown as { shape?: unknown }).shape;
  return (raw && typeof raw === "object" ? raw : {}) as Record<string, z.ZodTypeAny>;
}

function FieldInput({
  fieldKey,
  schema,
  value,
  accounts,
  onChange,
}: {
  fieldKey: string;
  schema: z.ZodTypeAny;
  value: unknown;
  accounts: AccountRow[];
  onChange: (v: unknown) => void;
}) {
  if (!schema) return null;
  const { inner, optional } = unwrap(schema);
  const label = schema.description ?? fieldKey;
  const cls = "h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm font-normal";
  const def = inner as unknown as { _def?: { typeName?: string; type?: string; values?: unknown[]; element?: z.ZodTypeAny } };
  const defBag = def._def ?? {};
  const typeName = defBag.typeName ?? defBag.type;

  if (typeName === "ZodEnum" && Array.isArray(defBag.values)) {
    const values = defBag.values as string[];
    return (
      <label className="grid gap-1 text-xs font-medium">{label}{optional ? "" : " *"}
        <select value={typeof value === "string" ? value : values[0]} onChange={(e) => onChange(e.target.value)} className={cls}>
          {values.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </label>
    );
  }
  if (typeName === "ZodBoolean") {
    return (
      <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-accent/40 p-2 text-xs font-medium">
        <span>{label}</span>
        <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
      </label>
    );
  }
  if (typeName === "ZodNumber") {
    return (
      <label className="grid gap-1 text-xs font-medium">{label}{optional ? "" : " *"}
        <input type="number" value={typeof value === "number" ? value : ""} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} className={cls} />
      </label>
    );
  }
  if (typeName === "ZodArray") {
    // zod 3 stores the item schema on `_def.type`; zod 4 uses `_def.element`.
    const elementSchema = (defBag as { element?: z.ZodTypeAny; type?: z.ZodTypeAny }).element
      ?? (defBag as { type?: z.ZodTypeAny }).type;
    const el = (elementSchema ? unwrap(elementSchema).inner : undefined) as unknown as
      | { _def?: { typeName?: string; values?: unknown[] } }
      | undefined;
    const enumValues = el?._def?.typeName === "ZodEnum" && Array.isArray(el._def.values)
      ? (el._def.values as string[])
      : null;
    if (enumValues) {
      const values = enumValues;
      const selected = Array.isArray(value) ? (value as string[]) : [];
      // Platform/account-style multi-select as checkboxes.
      if (fieldKey === "accountIds") {
        return (
          <div className="grid gap-1 text-xs font-medium">
            <span>{label} <span className="font-normal text-muted-foreground">(empty = all)</span></span>
            {accounts.length === 0 ? (
              <span className="font-normal text-amber-600">No connected accounts — <span className="underline" aria-disabled="true" data-pending-feature="/social-accounts">connect one</span>.</span>
            ) : (
              accounts.map((a) => (
                <label key={a.id} className="flex cursor-pointer items-center gap-2 font-normal">
                  <input
                    type="checkbox"
                    checked={selected.includes(a.id)}
                    onChange={() =>
                      onChange(selected.includes(a.id) ? selected.filter((x) => x !== a.id) : [...selected, a.id])
                    }
                    className="h-4 w-4 accent-primary"
                  />
                  {a.platform} — @{a.username ?? a.id.slice(0, 6)}
                </label>
              ))
            )}
          </div>
        );
      }
      return (
        <div className="grid gap-1 text-xs font-medium">
          <span>{label}{optional ? "" : " *"}</span>
          <div className="flex flex-wrap gap-1.5">
            {values.map((v) => {
              const on = selected.includes(v);
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => onChange(on ? selected.filter((x) => x !== v) : [...selected, v])}
                  aria-pressed={on}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                    on
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  {v}
                </button>
              );
            })}
          </div>
        </div>
      );
    }
    const text = Array.isArray(value) ? (value as unknown[]).join(", ") : "";
    return (
      <label className="grid gap-1 text-xs font-medium">{label}{optional ? "" : " *"}
        <input
          value={text}
          onChange={(e) => onChange(e.target.value.split(",").map((t) => t.trim()).filter(Boolean))}
          placeholder="comma, separated"
          className={cls}
        />
      </label>
    );
  }
  // Strings (and records as JSON text).
  if (fieldKey === "data") {
    const text = value && typeof value === "object" ? JSON.stringify(value) : "";
    return (
      <label className="grid gap-1 text-xs font-medium">{label}{optional ? "" : " *"}
        <input
          value={text}
          onChange={(e) => {
            try {
              onChange(e.target.value.trim() ? JSON.parse(e.target.value) : {});
            } catch {
              onChange({ _invalid: e.target.value });
            }
          }}
          placeholder='{"key": "value"}'
          className={cls}
        />
      </label>
    );
  }
  const long = fieldKey === "prompt" || fieldKey === "note" || (typeof value === "string" && value.length > 80);
  if (long) {
    return (
      <label className="grid gap-1 text-xs font-medium">{label}{optional ? "" : " *"}
        <textarea value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} rows={2} className="rounded-md border border-input bg-transparent px-2 py-1.5 text-sm font-normal" />
      </label>
    );
  }
  return (
    <label className="grid gap-1 text-xs font-medium">{label}{optional ? "" : " *"}
      <input value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} className={cls} />
    </label>
  );
}

function defaultsFor(capabilityId: string): Record<string, unknown> {
  const schema = CAPABILITY_CONFIG_SCHEMAS[capabilityId];
  if (!schema) return {};
  const parsed = schema.safeParse({});
  if (parsed.success) return parsed.data as Record<string, unknown>;
  // Fill only defaulted fields so required ones stay visibly empty.
  const out: Record<string, unknown> = {};
  const shape = shapeOf(schema);
  if (!Object.keys(shape).length) return out;
  for (const [k, field] of Object.entries(shape)) {
    const r = (field as z.ZodTypeAny).safeParse(undefined);
    if (r.success) out[k] = r.data;
  }
  return out;
}

/**
 * Templates leave required prompt fields empty, which blocks validation and
 * forces the customer to re-describe the goal. Seed the prompt from the goal so
 * a template is launchable after the details they actually care about.
 */
function withSeedPrompt(capabilityId: string, config: Record<string, unknown>, prompt: string): Record<string, unknown> {
  const schema = CAPABILITY_CONFIG_SCHEMAS[capabilityId];
  if (!schema || !prompt.trim()) return config;
  if (!("prompt" in shapeOf(schema))) return config;
  if (String(config.prompt ?? "").trim()) return config;
  return { ...config, prompt: prompt.trim() };
}

// ─── Builder ─────────────────────────────────────────────────────────────────

export interface ExistingWorkflow {
  id: string;
  name: string;
  goal?: string | null;
  trigger: WorkflowDraft["trigger"];
  steps: { id: string; capabilityId: string; config?: Record<string, unknown>; condition?: string; approvalRequired?: boolean; retry?: { attempts?: number; backoffMs?: number } }[];
  launchApprovalRequired?: boolean;
  maxCreditsPerRun?: number | null;
}

export function WorkflowBuilder({
  existing,
  initialPresetId,
  onDone,
}: {
  existing?: ExistingWorkflow | null;
  initialPresetId?: string | null;
  onDone: () => void;
}) {
  const [step, setStep] = useState(initialPresetId && !existing ? 3 : 1);
  const [name, setName] = useState(existing?.name ?? "");
  const [goal, setGoal] = useState(existing?.goal ?? "");
  const [goalId, setGoalId] = useState<string | null>(null);
  const [items, setItems] = useState<BuilderStep[]>(
    (existing?.steps ?? []).map((s) => ({
      clientId: s.id,
      capabilityId: s.capabilityId,
      config: (s.config ?? {}) as Record<string, unknown>,
      condition: s.condition,
      approvalRequired: s.approvalRequired,
      attempts: s.retry?.attempts,
      backoffMs: s.retry?.backoffMs,
    })),
  );
  const [trigger, setTrigger] = useState<WorkflowDraft["trigger"]>(
    existing?.trigger ?? { kind: "manual" },
  );
  const [launchApproval, setLaunchApproval] = useState(existing?.launchApprovalRequired ?? false);
  const [maxCredits, setMaxCredits] = useState<string>(
    existing?.maxCreditsPerRun != null ? String(existing.maxCreditsPerRun) : "",
  );
  const [dates, setDates] = useState<string[]>(
    existing?.trigger.kind === "custom-dates" ? (existing.trigger.dates ?? []) : [],
  );
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<(typeof CLOSED_CATEGORIES)[number] | "all">("all");
  const [validation, setValidation] = useState<{ ok: boolean; blockers: { label: string; detail: string; href?: string }[]; warnings: { label: string; detail: string }[]; estimatedCredits: number } | null>(null);
  const [dryRun, setDryRun] = useState<{ simulated: boolean; steps: { stepId: string; status: string; detail: string }[]; note: string } | null>(null);

  // A template click on the index page arrives as a preset id: fill the goal,
  // the name and the whole step sequence so the customer only reviews details.
  useEffect(() => {
    if (existing || !initialPresetId) return;
    const preset = GOAL_PRESETS.find((g) => g.id === initialPresetId);
    if (!preset) return;
    setGoalId(preset.id);
    setGoal(preset.description);
    setName((prev) => prev || preset.title);
    setItems(
      preset.capabilityIds.map((cid, i) => ({
        clientId: `step-${i + 1}`,
        capabilityId: cid,
        config: withSeedPrompt(cid, defaultsFor(cid), preset.description),
      })),
    );
  }, [initialPresetId, existing]);

  useEffect(() => {
    void fetch("/api/social-accounts", { headers: authHeaders() })
      .then((r) => r.json())
      .then((b) => {
        const flat: AccountRow[] = ((b.platforms ?? []) as { platform: string; accounts: { id: string; username: string | null }[] }[]).flatMap(
          (p) => p.accounts.map((a) => ({ id: a.id, platform: p.platform, username: a.username })),
        );
        setAccounts(flat);
      })
      .catch(() => {});
  }, []);

  const toDraft = useCallback((): WorkflowDraft => {
    const steps = items.map((it, i) => ({
      id: it.clientId || `step-${i + 1}`,
      capabilityId: it.capabilityId,
      config: it.config,
      ...(it.condition?.trim() ? { condition: it.condition.trim() } : {}),
      ...(it.approvalRequired ? { approvalRequired: true } : {}),
      ...(it.attempts ? { retry: { attempts: it.attempts, backoffMs: it.backoffMs ?? 5000 } } : {}),
    }));
    return {
      name: name.trim() || "Untitled workflow",
      ...(goal.trim() ? { goal: goal.trim() } : {}),
      steps,
      trigger: trigger.kind === "custom-dates" ? { ...trigger, dates } : trigger,
      ...(launchApproval ? { launchApprovalRequired: true } : {}),
      ...(maxCredits.trim() ? { maxCreditsPerRun: Number(maxCredits) } : {}),
    };
  }, [name, goal, items, trigger, dates, launchApproval, maxCredits]);

  const pickGoal = (id: string) => {
    const preset = GOAL_PRESETS.find((g) => g.id === id);
    if (!preset) return;
    setGoalId(id);
    setGoal(preset.description);
    setItems((prev) => {
      const have = new Set(prev.map((p) => p.capabilityId));
      const next = [...prev];
      preset.capabilityIds.forEach((cid, i) => {
        if (!have.has(cid)) {
          next.push({ clientId: `step-${Date.now()}-${i}`, capabilityId: cid, config: withSeedPrompt(cid, defaultsFor(cid), preset.description) });
        }
      });
      return next;
    });
  };

  const addCapability = (cid: string) => {
    const cap = getCapability(cid);
    if (!cap || cap.status !== "live") return;
    const clash = items.find((it) => cap.incompatibleWith.includes(it.capabilityId) || getCapability(it.capabilityId)?.incompatibleWith.includes(cid));
    if (clash) {
      setError(`"${cap.name}" cannot be combined with "${clash.capabilityId}".`);
      return;
    }
    setError(null);
    setItems((prev) => [...prev, { clientId: `step-${Date.now()}`, capabilityId: cid, config: withSeedPrompt(cid, defaultsFor(cid), goal) }]);
  };

  const runValidation = async () => {
    setBusy("validate");
    setError(null);
    try {
      const res = await fetch(
        existing ? `/api/workflows/${existing.id}/validate` : "/api/workflows/validate-draft",
        {
          method: "POST",
          headers: authHeaders(true),
          body: JSON.stringify(existing ? { draft: toDraft() } : { draft: toDraft() }),
        },
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Validation failed");
      setValidation(body);
      if (body.ok) setStep(4);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Validation failed");
    } finally {
      setBusy(null);
    }
  };

  const runDryRun = async () => {
    setBusy("dryrun");
    setError(null);
    try {
      const res = await fetch(
        existing ? `/api/workflows/${existing.id}/dry-run` : "/api/workflows/dry-run-draft",
        { method: "POST", headers: authHeaders(true), body: JSON.stringify({ draft: toDraft() }) },
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Test run failed");
      setDryRun(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Test run failed");
    } finally {
      setBusy(null);
    }
  };

  const save = async (activate: boolean) => {
    if (items.length === 0) {
      setError("Add at least one service in Step 2.");
      return;
    }
    setBusy(activate ? "activate" : "save");
    setError(null);
    try {
      let id = existing?.id;
      if (existing) {
        const res = await fetch(`/api/workflows/${existing.id}`, {
          method: "PATCH",
          headers: authHeaders(true),
          body: JSON.stringify({ draft: toDraft(), ...(activate ? { status: "ACTIVE" as const } : {}) }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? "Save failed");
        if (body.validation && !activate) setValidation(body.validation);
      } else {
        const res = await fetch("/api/workflows", {
          method: "POST",
          headers: authHeaders(true),
          body: JSON.stringify(toDraft()),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? "Save failed");
        id = body.workflow.id as string;
        setValidation(body.validation ?? null);
        if (activate) {
          const act = await fetch(`/api/workflows/${id}`, {
            method: "PATCH",
            headers: authHeaders(true),
            body: JSON.stringify({ status: "ACTIVE" }),
          });
          const abody = await act.json();
          if (!act.ok) throw new Error(abody.error ?? "Activation failed");
        }
      }
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
    }
  };

  const move = (i: number, dir: -1 | 1) => {
    setItems((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  const canContinue = step === 1 ? name.trim().length > 0 : step === 2 ? items.length > 0 : items.length > 0;
  const visibleCapabilities =
    category === "all" ? CAPABILITIES : CAPABILITIES.filter((c) => c.category === category);

  return (
    <div className="overflow-hidden rounded-2xl border border-border-strong bg-card shadow-[0_18px_48px_-24px_rgba(0,0,0,0.7)]">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {existing ? `Editing ${existing.name}` : "Build a workflow"}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {name.trim() || "Untitled workflow"} · {items.length} step{items.length === 1 ? "" : "s"} ·{" "}
            {TRIGGER_KINDS.find((t) => t.value === trigger.kind)?.label ?? trigger.kind}
          </p>
        </div>
        <button
          onClick={onDone}
          aria-label="Close builder"
          className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-col lg:flex-row">
        <aside className="border-b border-border px-3 py-3 lg:w-60 lg:shrink-0 lg:border-b-0 lg:border-r lg:px-4 lg:py-5">
          <ol className="flex gap-1.5 overflow-x-auto lg:flex-col lg:gap-1 lg:overflow-visible">
            {BUILDER_STEPS.map(({ n, label, hint }) => {
              const active = step === n;
              const done = step > n;
              return (
                <li key={n} className="shrink-0 lg:shrink">
                  <button
                    onClick={() => setStep(n)}
                    aria-current={active ? "step" : undefined}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                      active ? "bg-primary/10" : "hover:bg-accent/60",
                    )}
                  >
                    <span
                      className={cn(
                        "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums",
                        active
                          ? "bg-primary text-primary-foreground"
                          : done
                            ? "bg-emerald-500/15 text-emerald-500"
                            : "bg-accent text-muted-foreground",
                      )}
                    >
                      {done ? <Check className="h-3.5 w-3.5" /> : n}
                    </span>
                    <span className="min-w-0">
                      <span className={cn("block text-sm font-medium", active ? "text-foreground" : "text-muted-foreground")}>
                        {label}
                      </span>
                      <span className="hidden text-[11px] text-muted-foreground lg:block">{hint}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="mt-5 hidden rounded-lg border border-border bg-background/40 p-3 lg:block">
            <p className="text-[11px] font-medium text-muted-foreground">Runs in this order</p>
            {items.length === 0 ? (
              <p className="mt-1.5 text-[11px] text-muted-foreground/70">No steps yet.</p>
            ) : (
              <ol className="mt-2 flex flex-col gap-1.5">
                {items.map((it, i) => (
                  <li key={it.clientId} className="flex items-center gap-2">
                    <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent text-[10px] tabular-nums text-muted-foreground">
                      {i + 1}
                    </span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {getCapability(it.capabilityId)?.name ?? it.capabilityId}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <div className="px-4 py-5 sm:px-5">
            {step === 1 && (
              <div className="flex flex-col gap-5">
                <div>
                  <h3 className="text-base font-semibold">What should this workflow do?</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Pick a template to fill the steps for you, or start from a blank sequence.
                  </p>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {GOAL_PRESETS.map((g) => {
                    const Icon = PRESET_ICONS[g.id] ?? PRESET_FALLBACK_ICON;
                    const selected = goalId === g.id;
                    return (
                      <button
                        key={g.id}
                        onClick={() => pickGoal(g.id)}
                        aria-pressed={selected}
                        className={cn(
                          "flex items-start gap-3 rounded-xl border p-3 text-left transition-colors",
                          selected
                            ? "border-primary bg-primary/[0.06]"
                            : "border-border hover:border-border-strong hover:bg-accent/40",
                        )}
                      >
                        <span
                          className={cn(
                            "grid h-8 w-8 shrink-0 place-items-center rounded-lg",
                            selected ? "bg-primary/15 text-primary" : "bg-accent text-muted-foreground",
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{g.title}</span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                            {g.description}
                          </span>
                          <span className="mt-1.5 block text-[11px] tabular-nums text-muted-foreground">
                            {g.capabilityIds.length} steps
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid gap-3 sm:max-w-md">
                  <label className="grid gap-1.5 text-xs font-medium">
                    Workflow name
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Morning market video"
                      className="h-10 rounded-lg border border-input bg-background px-3 text-sm font-normal outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30"
                    />
                    <span className="text-[11px] font-normal text-muted-foreground">
                      This is how it shows up in your workflow list.
                    </span>
                  </label>
                  <label className="grid gap-1.5 text-xs font-medium">
                    <span>Goal <span className="font-normal text-muted-foreground">(optional)</span></span>
                    <textarea
                      value={goal}
                      onChange={(e) => {
                        setGoal(e.target.value);
                        setGoalId(null);
                      }}
                      rows={2}
                      placeholder="e.g. Post a market update video every morning at 8am"
                      className="rounded-lg border border-input bg-background px-3 py-2 text-sm font-normal outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30"
                    />
                  </label>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="flex flex-col gap-4">
                <div>
                  <h3 className="text-base font-semibold">Which services should it use?</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Steps run top to bottom in the order you select them. Unavailable services stay disabled with the reason.
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Service categories">
                  {(["all", ...CLOSED_CATEGORIES] as const).map((cat) => (
                    <button
                      key={cat}
                      role="tab"
                      aria-selected={category === cat}
                      onClick={() => setCategory(cat)}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-xs font-medium capitalize transition-colors",
                        category === cat
                          ? "bg-primary text-primary-foreground"
                          : "bg-accent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {visibleCapabilities.map((c) => {
                    const selected = items.some((it) => it.capabilityId === c.id);
                    const disabled = c.status !== "live";
                    return (
                      <button
                        key={c.id}
                        disabled={disabled}
                        onClick={() =>
                          selected
                            ? setItems((prev) => prev.filter((it) => it.capabilityId !== c.id))
                            : addCapability(c.id)
                        }
                        aria-pressed={selected}
                        title={disabled ? (c.statusNote ?? c.status) : c.description}
                        className={cn(
                          "flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors",
                          selected
                            ? "border-primary bg-primary/[0.06]"
                            : "border-border hover:border-border-strong hover:bg-accent/40",
                          disabled && "cursor-not-allowed opacity-50",
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-[6px] border",
                            selected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border-strong text-transparent",
                          )}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                            {c.name}
                            {!disabled && selected && (
                              <span className="rounded bg-primary/10 px-1.5 text-[10px] font-semibold text-primary">
                                step {items.findIndex((it) => it.capabilityId === c.id) + 1}
                              </span>
                            )}
                            {disabled && (
                              <span className="rounded bg-amber-500/10 px-1.5 text-[10px] font-semibold text-amber-600">
                                {c.status}
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                            {disabled ? (c.statusNote ?? c.description) : c.description}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                <p className="text-xs text-muted-foreground">
                  {items.length === 0
                    ? "Select at least one service to continue."
                    : `${items.length} selected — reorder them in the next step.`}
                </p>
              </div>
            )}

            {step === 3 && (
              <div className="flex flex-col gap-5">
                <div>
                  <h3 className="text-base font-semibold">Fine-tune each step</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Fill in what the step needs. Conditions, approvals and retries stay collapsed until you need them.
                  </p>
                </div>

                {items.length === 0 && (
                  <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
                    No services selected yet — go back to Services.
                  </p>
                )}

                <div className="flex flex-col gap-2.5">
                  {items.map((it, i) => {
                    const cap = getCapability(it.capabilityId);
                    const schema = CAPABILITY_CONFIG_SCHEMAS[it.capabilityId];
                    const shape = shapeOf(schema);
                    return (
                      <div key={it.clientId} className="overflow-hidden rounded-xl border border-border bg-background/40">
                        <div className="flex items-center gap-2.5 border-b border-border px-3 py-2">
                          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-[11px] font-semibold tabular-nums">
                            {i + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{cap?.name ?? it.capabilityId}</p>
                            {cap?.description && (
                              <p className="truncate text-[11px] text-muted-foreground">{cap.description}</p>
                            )}
                          </div>
                          <div className="flex shrink-0 gap-0.5">
                            <button onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30">
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label="Move down" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30">
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button onClick={() => setItems((prev) => prev.filter((x) => x.clientId !== it.clientId))} aria-label="Remove step" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-rose-500">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid gap-3 p-3 sm:grid-cols-2">
                          {Object.entries(shape).map(([k, field]) => (
                            <FieldInput
                              key={k}
                              fieldKey={k}
                              schema={field}
                              accounts={accounts}
                              value={it.config[k]}
                              onChange={(v) => setItems((prev) => prev.map((x) => (x.clientId === it.clientId ? { ...x, config: { ...x.config, [k]: v } } : x)))}
                            />
                          ))}
                        </div>

                        <details className="border-t border-border">
                          <summary className="cursor-pointer px-3 py-2 text-[11px] font-medium text-muted-foreground hover:text-foreground">
                            Advanced — run condition, approval, retries
                          </summary>
                          <div className="grid gap-2 px-3 pb-3 md:grid-cols-3">
                            <label className="grid gap-1 text-xs font-medium">Run only if <span className="font-normal text-muted-foreground">(optional)</span>
                              <input value={it.condition ?? ""} onChange={(e) => setItems((prev) => prev.map((x) => (x.clientId === it.clientId ? { ...x, condition: e.target.value } : x)))} placeholder="e.g. steps.gen.ok === true" className="h-9 rounded-md border border-input bg-transparent px-2 text-sm font-normal" />
                            </label>
                            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-accent/40 p-2 text-xs font-medium">
                              <span>Require approval</span>
                              <input type="checkbox" checked={Boolean(it.approvalRequired)} onChange={(e) => setItems((prev) => prev.map((x) => (x.clientId === it.clientId ? { ...x, approvalRequired: e.target.checked } : x)))} className="h-4 w-4 accent-primary" />
                            </label>
                            <label className="grid gap-1 text-xs font-medium">Retries
                              <input type="number" min={1} max={10} value={it.attempts ?? 3} onChange={(e) => setItems((prev) => prev.map((x) => (x.clientId === it.clientId ? { ...x, attempts: Number(e.target.value) } : x)))} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm font-normal" />
                            </label>
                          </div>
                        </details>
                      </div>
                    );
                  })}
                </div>

                <div className="overflow-hidden rounded-xl border border-border bg-background/40">
                  <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                    <Clock3 className="h-3.5 w-3.5 text-primary" />
                    <p className="text-sm font-medium">When should it run?</p>
                  </div>
                  <div className="grid gap-3 p-3 sm:grid-cols-2">
                    <label className="grid gap-1 text-xs font-medium">Schedule
                      <select value={trigger.kind} onChange={(e) => setTrigger({ kind: e.target.value as WorkflowDraft["trigger"]["kind"] })} className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
                        {TRIGGER_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                      </select>
                    </label>
                    {trigger.kind === "event" && (
                      <label className="grid gap-1 text-xs font-medium">Event
                        <select value={trigger.event ?? ""} onChange={(e) => setTrigger({ ...trigger, event: e.target.value })} className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
                          <option value="">Pick an event…</option>
                          {WORKFLOW_EVENTS.map((ev) => <option key={ev} value={ev}>{ev}</option>)}
                        </select>
                      </label>
                    )}
                    {trigger.kind !== "manual" && trigger.kind !== "event" && trigger.kind !== "custom-dates" && (
                      <label className="grid gap-1 text-xs font-medium">First run
                        <input type="datetime-local" value={trigger.startAt ?? ""} onChange={(e) => setTrigger({ ...trigger, startAt: e.target.value })} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm font-normal" />
                      </label>
                    )}
                  </div>
                  {trigger.kind === "custom-dates" && (
                    <div className="flex flex-col gap-2 px-3 pb-3">
                      {dates.map((d, i) => (
                        <div key={i} className="flex gap-2">
                          <input type="datetime-local" value={d} onChange={(e) => setDates((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))} className="h-9 flex-1 rounded-md border border-input bg-transparent px-2 text-sm" />
                          <button onClick={() => setDates((prev) => prev.filter((_, j) => j !== i))} className="rounded-md border border-border px-2 text-xs text-muted-foreground hover:text-rose-500">Remove</button>
                        </div>
                      ))}
                      <button onClick={() => setDates((prev) => [...prev, ""])} className="text-left text-xs font-medium text-primary hover:underline">+ Add date</button>
                    </div>
                  )}
                  <details className="border-t border-border">
                    <summary className="cursor-pointer px-3 py-2 text-[11px] font-medium text-muted-foreground hover:text-foreground">
                      Limits and approvals
                    </summary>
                    <div className="grid gap-2 px-3 pb-3 md:grid-cols-2">
                      <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-accent/40 p-2 text-xs font-medium">
                        <span>Require approval to launch</span>
                        <input type="checkbox" checked={launchApproval} onChange={(e) => setLaunchApproval(e.target.checked)} className="h-4 w-4 accent-primary" />
                      </label>
                      <label className="grid gap-1 text-xs font-medium">Max AI credits per run
                        <input type="number" min={0} value={maxCredits} onChange={(e) => setMaxCredits(e.target.value)} placeholder="Uncapped" className="h-9 rounded-md border border-input bg-transparent px-2 text-sm font-normal" />
                      </label>
                    </div>
                  </details>
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="flex flex-col gap-5">
                <div>
                  <h3 className="text-base font-semibold">Review and launch</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    This is exactly what runs. Test it first — a test run does not generate, post, spend or queue anything.
                  </p>
                </div>

                <ol className="flex flex-wrap items-center gap-2">
                  {items.map((it, i) => (
                    <li key={it.clientId} className="flex items-center gap-2">
                      <span className="flex items-center gap-2 rounded-lg border border-border bg-background/40 py-1.5 pl-1.5 pr-3">
                        <span className="grid h-5 w-5 place-items-center rounded-full bg-primary/15 text-[10px] font-semibold tabular-nums text-primary">
                          {i + 1}
                        </span>
                        <span className="text-xs font-medium">
                          {getCapability(it.capabilityId)?.name ?? it.capabilityId}
                        </span>
                        {it.approvalRequired && (
                          <span className="rounded bg-amber-500/10 px-1.5 text-[10px] font-semibold text-amber-600">approval</span>
                        )}
                      </span>
                      {i < items.length - 1 && <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/50" />}
                    </li>
                  ))}
                  {items.length === 0 && (
                    <li className="text-xs text-muted-foreground">No services — go back to Services.</li>
                  )}
                </ol>

                <dl className="grid gap-x-6 gap-y-2 rounded-xl border border-border bg-background/40 p-3 text-xs sm:grid-cols-2">
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">Runs</dt>
                    <dd className="font-medium">
                      {TRIGGER_KINDS.find((t) => t.value === trigger.kind)?.label ?? trigger.kind}
                      {trigger.kind === "event" && trigger.event ? ` · ${trigger.event}` : ""}
                      {trigger.kind === "custom-dates" ? ` · ${dates.length} date${dates.length === 1 ? "" : "s"}` : ""}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">Steps</dt>
                    <dd className="font-medium tabular-nums">{items.length}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">Launch approval</dt>
                    <dd className="font-medium">{launchApproval ? "Required" : "Not required"}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">Credit cap</dt>
                    <dd className="font-medium">{maxCredits.trim() ? `${maxCredits} per run` : "Uncapped"}</dd>
                  </div>
                </dl>

                <div className="flex flex-wrap gap-2">
                  <button onClick={() => void runValidation()} disabled={busy === "validate"} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-accent disabled:opacity-50">
                    {busy === "validate" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    {busy === "validate" ? "Checking…" : "Check readiness"}
                  </button>
                  <button onClick={() => void runDryRun()} disabled={busy === "dryrun"} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-accent disabled:opacity-50">
                    <Wand2 className="h-3.5 w-3.5" /> {busy === "dryrun" ? "Testing…" : "Test run (nothing is posted)"}
                  </button>
                </div>

                {validation && (
                  <div className="flex flex-col gap-1.5 text-xs">
                    <p className={validation.ok ? "font-semibold text-emerald-600" : "font-semibold text-rose-500"}>
                      {validation.ok ? `Ready — about ${validation.estimatedCredits} credits per run.` : "Blocked — resolve each item:"}
                    </p>
                    {validation.blockers.map((b, i) => (
                      <p key={i} className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-rose-600">
                        <strong>{b.label}:</strong> {b.detail}{" "}
                        {b.href && <Link href={b.href} className="underline">Fix →</Link>}
                      </p>
                    ))}
                    {validation.warnings.map((w, i) => (
                      <p key={i} className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-600">
                        <strong>{w.label}:</strong> {w.detail}
                      </p>
                    ))}
                  </div>
                )}

                {dryRun && (
                  <div className="flex flex-col gap-1.5 text-xs">
                    <p className="font-semibold">Simulated test — nothing was generated, posted, spent, or enqueued.</p>
                    {dryRun.steps.map((s) => (
                      <p key={s.stepId} className={cn("rounded-lg border border-border p-2", s.status === "would-fail" && "border-rose-500/30 text-rose-600", s.status === "would-run" && "text-emerald-600")}>
                        <strong>{s.stepId}</strong> · {s.status} — {s.detail}
                      </p>
                    ))}
                  </div>
                )}

                {error && <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-600">{error}</p>}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border bg-background/40 px-4 py-3">
            <p className="text-xs text-muted-foreground">
              Step {step} of 4
              {step === 1 && !name.trim() ? " — name the workflow to continue" : step === 2 && !canContinue ? " — pick a service to continue" : ""}
            </p>
            <div className="ml-auto flex flex-wrap gap-2">
              {step > 1 && (
                <button onClick={() => setStep(step - 1)} className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </button>
              )}
              {step < 4 && (
                <button
                  onClick={() => setStep(step + 1)}
                  disabled={!canContinue}
                  className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:brightness-110 disabled:opacity-40"
                >
                  Continue <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
              {step === 4 && (
                <>
                  <button onClick={() => void save(false)} disabled={busy === "save" || items.length === 0} className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium hover:bg-accent disabled:opacity-40">
                    {busy === "save" ? "Saving…" : "Save draft"}
                  </button>
                  <button
                    onClick={() => void save(true)}
                    disabled={busy === "activate" || items.length === 0 || (validation !== null && !validation.ok)}
                    title={validation !== null && !validation.ok ? "Resolve blockers first" : "Save and start running on its schedule"}
                    className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:brightness-110 disabled:opacity-40"
                  >
                    <Rocket className="h-3.5 w-3.5" />
                    {busy === "activate" ? "Activating…" : "Activate workflow"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
