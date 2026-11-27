"use client";

/**
 * Resolves the active organization id for API calls from the client.
 *
 * Priority:
 *   1. The actively selected account (`amos-active-org` in localStorage), set
 *      by the sidebar WorkspaceSwitcher / account menus.
 *   2. The build-time NEXT_PUBLIC_ORG_ID (a dev placeholder).
 *   3. A literal "dev-org" fallback.
 *
 * In a real flow the org must come from the authenticated session — this
 * client-side selection is a localStorage mirror of the same choice, and the
 * server still authorizes every request against the session.
 */

import {
  ACTIVE_ORG_KEY,
  getDefaultOrgId,
} from "@/features/workspace/contracts/constants";

export { ACTIVE_ORG_KEY };

/** Org currently selected on the client (localStorage mirror of the account). */
export function getOrgId(): string {
  if (typeof window === "undefined") return getDefaultOrgId();
  try {
    return window.localStorage.getItem(ACTIVE_ORG_KEY) ?? getDefaultOrgId();
  } catch {
    return getDefaultOrgId();
  }
}

/** Persist the active org selection for all subsequent API calls. */
export function setActiveOrgId(organizationId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ACTIVE_ORG_KEY, organizationId);
  } catch {
    // Private mode — org switch just won't persist past the reload.
  }
}

/** Clear the active org selection (resets to the default/dev org). */
export function clearActiveOrgId(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ACTIVE_ORG_KEY);
  } catch { /* Optional persisted preference: continue with the in-memory value. */ }
}