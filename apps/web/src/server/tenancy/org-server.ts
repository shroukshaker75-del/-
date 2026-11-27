import { cookies } from "next/headers";
import { getCurrentUser } from "@/server/auth/session";
import { resolveAccountState } from "@/server/tenancy/account-server";

/**
 * Server-side org id resolution for SSR/data fetching.
 *
 * Returns the active organization id from the authenticated session, or null if
 * not signed in / no workspace selected. Never falls back to a hardcoded value.
 */
export async function getServerOrgId(): Promise<string | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const state = await resolveAccountState((await cookies()).get("amos-active-org")?.value ?? null);
  return state.current?.id ?? null;
}
