"use client";

import { useEffect, useState } from "react";
import { api } from "@/shared/http/api";
import { DEFAULT_CURRENCY_PREF, DEFAULT_TIMEZONE_PREF } from "@/features/workspace/contracts/format";

// ─── Workspace localization prefs, readable from any client component ───────
// Fail-soft twin of the server reader (lib/workspace-prefs.ts): pages that
// format money/dates must never fail to render because a preference fetch
// failed, so an error resolves to the documented defaults — identical to what
// the settings page shows before its own load completes.
//
// NOTE on defaults: the canonical DEFAULT_WORKSPACE_PREFS lives in
// lib/workspace-prefs, which imports prisma and must stay out of the client
// bundle. The two label constants above are client-safe copies pinned to the
// same strings by workspace-format.test.ts (drift detector).
//
// Module-level cache (60s TTL, mirroring the server reader) + in-flight
// dedupe so N mounted money/date surfaces share one GET /api/settings.
// No localStorage: prefs are server truth and would go stale after a save.

interface SettingsResponse {
  preferences?: Record<string, unknown>;
}

let cached: { until: number; currency: string; timezone: string } | null = null;
let inflight: Promise<{ currency: string; timezone: string }> | null = null;

function str(v: unknown, fallback: string): string {
  return typeof v === "string" && v ? v : fallback;
}

async function loadPrefs(): Promise<{ currency: string; timezone: string }> {
  if (cached && cached.until > Date.now()) {
    return { currency: cached.currency, timezone: cached.timezone };
  }
  if (!inflight) {
    inflight = api<SettingsResponse>("/settings")
      .then((data) => {
        const prefs = data?.preferences ?? {};
        return {
          currency: str(prefs.currency, DEFAULT_CURRENCY_PREF),
          timezone: str(prefs.timezone, DEFAULT_TIMEZONE_PREF),
        };
      })
      .catch(() => ({ currency: DEFAULT_CURRENCY_PREF, timezone: DEFAULT_TIMEZONE_PREF }))
      .then((next) => {
        cached = { ...next, until: Date.now() + 60_000 };
        return next;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export interface WorkspacePrefsState {
  /** Raw Operating Currency label (e.g. "EUR (€) Eurozone"). */
  currency: string;
  /** Raw Timezone Base label (e.g. "(GMT+00:00) UTC Universal"). */
  timezone: string;
  /** True until the first load settles (defaults are already applied). */
  loading: boolean;
}

export function useWorkspacePrefs(): WorkspacePrefsState {
  const [state, setState] = useState<WorkspacePrefsState>(() => ({
    currency: cached?.currency ?? DEFAULT_CURRENCY_PREF,
    timezone: cached?.timezone ?? DEFAULT_TIMEZONE_PREF,
    loading: cached === null,
  }));

  useEffect(() => {
    let cancelled = false;
    void loadPrefs().then((next) => {
      if (!cancelled) setState({ ...next, loading: false });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
