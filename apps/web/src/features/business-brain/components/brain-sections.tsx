"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bot, History, Loader2, Package, Palette, Swords, UserCheck, Users, Wrench } from "lucide-react";
import "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/shared/utils";
import { getOrgId } from "@/features/workspace/hooks/selection";

type WorkMode = "ai" | "manual";

interface BrainSection {
  key: string;
  href: string;
  title: string;
  description: string;
  icon: React.ReactNode;
  /** Where the AI does this task on the user's behalf (null = manual only). */
  aiHref: string | null;
  aiLabel: string;
}

const SECTIONS: BrainSection[] = [
  {
    key: "products",
    href: "/business-brain/products",
    title: "Products",
    description: "Track your product catalog, pricing, and key features.",
    icon: <Package className="h-5 w-5" />,
    aiHref: "/research",
    aiLabel: "Enrich with AI research",
  },
  {
    key: "services",
    href: "/business-brain/services",
    title: "Services",
    description: "Define the services you offer and their pricing.",
    icon: <Wrench className="h-5 w-5" />,
    aiHref: "/research",
    aiLabel: "Enrich with AI research",
  },
  {
    key: "audiences",
    href: "/business-brain/audiences",
    title: "Audiences",
    description: "Target segments, demographics, interests, and objections.",
    icon: <Users className="h-5 w-5" />,
    aiHref: "/personas",
    aiLabel: "Generate personas with AI",
  },
  {
    key: "brand",
    href: "/business-brain/brand",
    title: "Brand",
    description: "Visual identity, tone, voice, and positioning.",
    icon: <Palette className="h-5 w-5" />,
    aiHref: "/branding",
    aiLabel: "Build brand with AI",
  },
  {
    key: "competitors",
    href: "/business-brain/competitors",
    title: "Competitors",
    description: "Watch competitive strengths, weaknesses, and pricing.",
    icon: <Swords className="h-5 w-5" />,
    aiHref: "/business-brain/competitors",
    aiLabel: "Analyze with AI",
  },
  {
    key: "history",
    href: "/business-brain/marketing-history",
    title: "Marketing History",
    description: "Record past campaigns, ads, and their performance.",
    icon: <History className="h-5 w-5" />,
    aiHref: null,
    aiLabel: "",
  },
  {
    key: "knowledge",
    href: "/knowledge",
    title: "Knowledge Base",
    description: "PDFs, catalogs, price lists — AI reads them as evidence.",
    icon: <UserCheck className="h-5 w-5" />,
    aiHref: "/knowledge",
    aiLabel: "Index with AI search",
  },
];

/**
 * Client island: per-section "AI does it" vs "I'll do it" work-mode switch.
 * Lives under the server-rendered Business Brain page so the completeness
 * widget (prisma-backed, server-only) never enters the browser bundle.
 */
export function BrainSections() {
  const [modes, setModes] = useState<Record<string, WorkMode>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/business-brain/modes", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        setModes(((await res.json()) as { modes: Record<string, WorkMode> }).modes ?? {});
      }
    } catch {
      // Manual everywhere until the API answers.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setMode = useCallback(async (section: string, mode: WorkMode) => {
    setSaving(section);
    try {
      const res = await fetch("/api/business-brain/modes", {
        method: "PATCH",
        headers: { "x-organization-id": getOrgId(), "Content-Type": "application/json" },
        body: JSON.stringify({ section, mode }),
      });
      if (res.ok) {
        setModes(((await res.json()) as { modes: Record<string, WorkMode> }).modes);
      }
    } finally {
      setSaving(null);
    }
  }, []);

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading work modes…
      </p>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {SECTIONS.map((section) => {
        const mode = modes[section.key] ?? "manual";
        const ai = mode === "ai";
        return (
          <Card key={section.key} className={cn("flex h-full flex-col", ai && "border-primary/40")}>
            <CardHeader>
              <div className="mb-2 flex items-center justify-between">
                <div
                  className={cn(
                    "flex h-10 w-10 items-center justify-center rounded-lg",
                    !ai && "border border-border bg-muted",
                  )}
                  style={
                    ai
                      ? { backgroundColor: "color-mix(in srgb, var(--primary) 18%, transparent)", color: "var(--primary)" }
                      : undefined
                  }
                >
                  {section.icon}
                </div>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                    ai ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground",
                  )}
                >
                  <Bot className="h-3 w-3" />
                  {ai ? "AI handles it" : "Manual"}
                </span>
              </div>
              <CardTitle className="text-base">{section.title}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-3">
              <p className="text-sm text-muted-foreground">{section.description}</p>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-border p-1 text-xs font-medium">
                {(["ai", "manual"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={saving === section.key}
                    onClick={() => void setMode(section.key, m)}
                    className={cn(
                      "rounded-md px-2 py-1.5 transition-colors",
                      mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {m === "ai" ? "✨ AI does it" : "✍️ I'll do it"}
                  </button>
                ))}
              </div>
              <div className="mt-auto flex gap-2">
                {ai && section.aiHref ? (
                  <Link href={section.aiHref} className="flex-1">
                    <Button size="sm" className="w-full">
                      <Bot className="h-4 w-4" /> {section.aiLabel}
                    </Button>
                  </Link>
                ) : (
                  <Link href={section.href} className="flex-1">
                    <Button size="sm" variant="outline" className="w-full">
                      Manage {section.title.toLowerCase()}
                    </Button>
                  </Link>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
