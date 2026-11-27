/**
 * Shared org constants. Server + client safe (no "use client" directive),
 * so both Route Handlers and client components can reference the same key.
 */

export const ACTIVE_ORG_KEY = "amos-active-org";

const DEV_ORG_ID = "dev-org";

/** Build-time default org: NEXT_PUBLIC_ORG_ID (dev placeholder) or "dev-org". */
export function getDefaultOrgId(): string {
  return process.env.NEXT_PUBLIC_ORG_ID ?? DEV_ORG_ID;
}