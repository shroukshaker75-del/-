"use client";

import { useEffect, useState } from "react";

/**
 * How much Business Brain context the AI autofill has, for the bar above a form.
 *
 * Mirrors `AutofillContext` in `@ai-marketing-os/domain`. Duplicated as a local
 * type rather than imported so this hook stays usable without pulling the whole
 * server-side domain barrel into a client bundle.
 */
export interface AutofillContext {
  level: "empty" | "partial" | "ready";
  filled: string[];
  missing: string[];
  relations: { products: boolean; brands: boolean; audiences: boolean };
  message: string | null;
}

export type AutofillContextState =
  /** Still loading. Treat as unknown: show the old prompt, never a wrong one. */
  | { status: "loading" }
  | { status: "ready"; context: AutofillContext }
  | { status: "unknown" };

/**
 * Cached per organization for the life of the page.
 *
 * Five forms share one answer, and the answer only changes when the user edits
 * their profile — which is a navigation away, so it re-fetches on its own. A
 * module-level cache also stops five components from racing five identical
 * requests on first paint, which is what a naive `useEffect` fetch would do.
 */
const cache = new Map<string, AutofillContext>();
let inFlight = new Map<string, Promise<AutofillContext | null>>();

function readOrgId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem("amos-active-org");
  } catch {
    return null;
  }
}

async function fetchContext(): Promise<AutofillContext | null> {
  const orgId = readOrgId();
  if (!orgId) return null;

  const cached = cache.get(orgId);
  if (cached) return cached;

  const existing = inFlight.get(orgId);
  if (existing) return existing;

  const request = (async (): Promise<AutofillContext | null> => {
    try {
      const res = await fetch("/api/business-brain/autofill-context", {
        headers: { "x-organization-id": orgId },
        cache: "no-store",
      });
      if (!res.ok) return null;
      const body = (await res.json()) as AutofillContext;
      if (typeof body?.level !== "string") return null;
      cache.set(orgId, body);
      return body;
    } catch {
      // A failed status check must never hide a working feature, so this
      // returns null and the caller keeps the pre-existing prompt.
      return null;
    } finally {
      inFlight.delete(orgId);
    }
  })();

  inFlight.set(orgId, request);
  return request;
}

/**
 * Read autofill context. `status: "unknown"` covers both "still loading" and
 * "the check failed", and in both cases the caller should fall back to whatever
 * it showed before this hook existed.
 */
export function useAutofillContext(): AutofillContextState {
  const [state, setState] = useState<AutofillContextState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    void fetchContext().then((context) => {
      if (!active) return;
      setState(context ? { status: "ready", context } : { status: "unknown" });
    });
    return () => {
      active = false;
    };
  }, []);

  return state;
}

/** Test seam: drops the memo so a new organization is measured on its own. */
export function __resetAutofillContextCache(): void {
  cache.clear();
  inFlight = new Map();
}
