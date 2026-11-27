"use client";

import { useCallback, useEffect, useState } from "react";
import { Unplug } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { buttonVariants } from "@/components/ui/button";
import { getOrgId } from "@/features/workspace/hooks/selection";
import { cn } from "@/shared/utils";

// ─── Social-account gate ─────────────────────────────────────────────────────
// Tasks / Agents / Automations only do real work when at least one ACTIVE
// social account exists. Without it the pages previously rendered hardcoded
// demo numbers (14 running, 99.92%, 1,482 rows) — now they render a wall.

export function useAccountGate() {
  const [activeCount, setActiveCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/social-accounts", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (!res.ok) {
        setActiveCount(0);
        return;
      }
      const body = (await res.json()) as {
        platforms?: { accounts: { status?: string }[] }[];
      };
      const n = ((body.platforms ?? []) as { accounts: { status?: string }[] }[])
        .flatMap((p) => p.accounts ?? [])
        .filter((a) => a.status === "ACTIVE").length;
      setActiveCount(n);
    } catch {
      setActiveCount(0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { activeCount, blocked: !loading && activeCount === 0, loading, refresh };
}

export function AccountGateWall({ feature }: { feature: string }) {
  return (
    <EmptyState
      icon={<Unplug className="h-6 w-6" />}
      title="Connect Facebook, TikTok or another account first"
      description={`Connect a social account to unlock ${feature}. Nothing here runs on demo data — every number comes from your workspace.`}
      action={
        <span className={cn(buttonVariants({ variant: "default", size: "sm" }))} aria-disabled="true" data-pending-feature="/social-accounts">
          Connect an account
        </span>
      }
    />
  );
}
