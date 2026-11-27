import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCompletenessForOrg } from "@/features/business-brain/server/completeness";

export async function CompletenessOverview() {
  const data = await getCompletenessForOrg();
  const score = data?.score ?? 0;
  const missingCount = data?.missingItems.length ?? 0;

  const filled = Math.round(score / 10);
  const bar = "█".repeat(filled) + "░".repeat(10 - filled);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">Business Brain Completeness</CardTitle>
        <Link
          href="/business-brain/completeness"
          className="text-sm text-primary hover:underline"
        >
          Details
        </Link>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-end justify-between">
          <span className="font-mono text-sm text-muted-foreground">{bar}</span>
          <span className="text-3xl font-semibold">{score}%</span>
        </div>
        <p className="text-sm text-muted-foreground">
          {score === 100
            ? "Your business brain is fully loaded."
            : `${missingCount} item${missingCount === 1 ? "" : "s"} could be added to strengthen your business brain.`}
        </p>
      </CardContent>
    </Card>
  );
}
