import Link from "next/link";
import { Building2 } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { buttonVariants } from "@/components/ui/button";
import { CompletenessOverview } from "./completeness-overview";
import { BrainSections } from "./brain-sections";
import { cn } from "@/shared/utils";

export default function BusinessBrainPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Business Brain"
        description="The single source of truth about your business. Per section, choose: let the AI work on it on your behalf — or add everything yourself." data-tour="business-brain-business-brain"
      />

      <CompletenessOverview />

      {/* The core identity fields are not a work-mode section — there is no AI
          alternative to typing your own business name — so they get a direct
          link instead of a card in the grid below. This is also where the
          onboarding 409 sends the user, so it has to be reachable from here. */}
      <Link
        href="/business-brain/profile"
        className={cn(
          buttonVariants({ variant: "outline" }),
          "w-fit gap-2 text-muted-foreground hover:text-foreground",
        )}
      >
        <Building2 className="h-4 w-4" />
        Edit business profile
      </Link>

      <BrainSections />
    </div>
  );
}
