"use client";

import { useCallback, useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import type { AccountState } from "@/features/workspace/contracts/account";
import { api } from "@/shared/http/api";
import { ACTIVE_ORG_KEY } from "@/features/workspace/contracts/constants";
import {
  clearActiveOrgId,
  setActiveOrgId,
} from "@/features/workspace/hooks/selection";

/**
 * Client-side account state: the signed-in user (when auth is wired), the
 * list of workspaces/businesses, and the currently active one. `switchOrg`
 * updates localStorage immediately and reloads so every request re-scopes to
 * the new tenant; `createBusiness` spins up a new workspace and drops the
 * user into onboarding to fill in its details.
 *
 * `initial` is the state the server already resolved while rendering. When
 * supplied, the hook starts from it and skips the first GET, so the shell
 * paints with real data instead of a "Loading." placeholder that resolves
 * after hydration. `refresh` is still available for explicit re-fetches.
 */
export function useAccounts(initial?: AccountState) {
  const [state, setState] = useState<AccountState>(
    initial ?? {
      user: null,
      devMode: true,
      organizations: [],
      current: null,
    },
  );
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await api<AccountState>("/account");
      setState(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load accounts");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initial) return;
    void refresh();
  }, [initial, refresh]);

  useEffect(() => {
    // Seed the client mirror from the server-resolved workspace. After a
    // fresh sign-in localStorage is empty (login clears it deliberately) and
    // every mutation would otherwise go out with the default org id and 403.
    // Only fills when absent — an explicit selection is never overridden.
    // Self-heals a stale selection too: if the stored id is not among the
    // user's workspaces (deleted org, seeded placeholder, another account on
    // a shared browser), it is replaced with the server-resolved current org
    // so billing and every other org-scoped call stop 403ing.
    if (!state.current) return;
    try {
      const stored = window.localStorage.getItem(ACTIVE_ORG_KEY);
      const known = state.organizations.some((o) => o.id === stored);
      if (!stored || !known) {
        setActiveOrgId(state.current.id);
      }
    } catch {
      // Private mode — selection just won't persist past reload.
    }
  }, [state.current, state.organizations]);

  const switchOrg = useCallback(
    async (organizationId: string) => {
      // Mirror the choice locally first so the sidebar doesn't flicker, then
      // tell the server so it writes the cookie the dashboard layout reads
      // during SSR. The server re-checks membership and rejects an id this user
      // does not belong to, so a stale or tampered selection cannot persist.
      try {
        await api("/account/switch", { method: "POST", body: { organizationId } });
        setActiveOrgId(organizationId);
      } catch {
        // The switch is a preference, not the security boundary — the org
        // resolver rejects unauthorized ids on the next API call regardless.
      }
      window.location.reload();
    },
    [],
  );

  const createBusiness = useCallback(async (name: string) => {
    const res = await api<{ ok: boolean; organizationId: string }>(
      "/account/create",
      { method: "POST", body: { name } },
    );
    setActiveOrgId(res.organizationId);
    window.location.href = "/onboarding";
  }, []);

  /**
   * Sign out for real.
   *
   * This used to only clear the active workspace and go to the landing page —
   * a "sign out" in name only: the session cookie survived and every protected
   * route still resolved the same user. `signOut` deletes the database Session
   * row server-side, so "logout → session destroyed → protected route 401"
   * actually holds.
   */
  const logout = useCallback(async () => {
    // Clear the local mirror of the active workspace. localStorage outlives the
    // session, so on a shared browser the next person to sign in would
    // otherwise start pointed at the previous user's workspace. The server-side
    // membership check would reject it, but starting pointed at someone else's
    // business is a bad first impression and a needless 403.
    clearActiveOrgId();

    try {
      await signOut({ callbackUrl: "/" });
    } catch {
      // If NextAuth could not clear the cookie, go through the raw endpoint
      // rather than leaving the user half-signed-out with a live session.
      window.location.href = "/api/auth/signout";
    }
  }, []);

  return {
    ...state,
    loading,
    error,
    refresh,
    switchOrg,
    createBusiness,
    logout,
  };
}