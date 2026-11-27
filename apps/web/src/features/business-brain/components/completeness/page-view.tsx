import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCompletenessForOrg } from "@/features/business-brain/server/completeness";

// Maps a missing item label to a relevant section for the "Add" link.
function sectionForItem(item: string): { href: string; label: string } | null {
  const lower = item.toLowerCase();
  if (lower.includes("product") || lower.includes("service")) {
    return { href: "/business-brain/products", label: "Products" };
  }
  if (lower.includes("audience") || lower.includes("interest") || lower.includes("age")) {
    return { href: "/business-brain/audiences", label: "Audiences" };
  }
  if (lower.includes("brand") || lower.includes("color") || lower.includes("tone")) {
    return { href: "/business-brain/brand", label: "Brand" };
  }
  if (lower.includes("competitor")) {
    return { href: "/business-brain/competitors", label: "Competitors" };
  }
  if (lower.includes("campaign") || lower.includes("ad")) {
    return { href: "/business-brain/marketing-history", label: "Marketing History" };
  }
  return { href: "/business-brain/profile", label: "Business details" };
}

export default async function CompletenessPage() {
  const data = await getCompletenessForOrg();
  const score = data?.score ?? 0;
  const missingItems = data?.missingItems ?? [];

  const filled = Math.round(score / 10);
  const bar = "█".repeat(filled) + "░".repeat(10 - filled);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Completeness"
        description="How complete is your Business Brain? Use the checklist below to strengthen it."
      />

      <Card data-tour="business-brain-completeness-overall-score">
        <CardHeader>
          <CardTitle className="text-base">Overall score</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <div className="flex-1 space-y-2">
              <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${score}%` }}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm text-muted-foreground">
                  {bar}
                </span>
                <span className="text-4xl font-semibold">{score}%</span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card data-tour="business-brain-completeness-missing-items-missing-items-length">
        <CardHeader>
          <CardTitle className="text-base">
            Missing items ({missingItems.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {missingItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing missing — your business brain is fully loaded.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {missingItems.map((item) => {
                const target = sectionForItem(item);
                return (
                  <li
                    key={item}
                    className="flex items-center justify-between gap-4 py-3"
                  >
                    <span className="text-sm">{item}</span>
                    {target && (
                      <Link
                        href={target.href}
                        className="shrink-0 text-sm text-primary hover:underline"
                      >
                        Add
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
