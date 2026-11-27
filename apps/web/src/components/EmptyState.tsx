import { Card } from "@/components/ui/card";
import { cn } from "@/shared/utils";

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <Card className={cn("flex flex-col items-center justify-center gap-3 p-10 text-center", className)}>
      {icon && (
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-secondary/60 text-muted-foreground [&_svg]:h-6 [&_svg]:w-6">
          {icon}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {description && <p className="mx-auto max-w-sm text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </Card>
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   FirstRunState

   EmptyState answers "there is nothing here". This answers "you haven't
   started", which is a completely different moment and was being rendered
   with the same component.

   The distinction matters because a solo owner landing on an empty table
   doesn't conclude "I have no data" — they conclude "this isn't for people
   like me" and leave. So the first-run state does three things the old one
   didn't: it explains the feature in plain words, it shows what they'll end
   up with, and it offers exactly one obvious next action.

   Keep EmptyState for genuinely-empty results (filters matching nothing).
   Reach for this when the workspace has never had a single row.

   `example` is a preview of the real thing, not a screenshot — it should be
   built from the same primitives the populated view uses, so what they see
   here is what they get.
   ══════════════════════════════════════════════════════════════════════════ */

interface FirstRunStateProps {
  icon?: React.ReactNode;
  /** What they'll end up with, in their words. */
  title: string;
  /** One or two plain sentences. No system vocabulary. */
  description: string;
  /** The single obvious next action. */
  action?: React.ReactNode;
  /** Anything below the action: skip links, notes, reassurance. */
  footer?: React.ReactNode;
  /** A preview of the populated view. Omit for features with nothing to show. */
  example?: React.ReactNode;
  /** Label above the preview. Defaults to "Example". */
  exampleLabel?: string;
  className?: string;
}

export function FirstRunState({
  icon,
  title,
  description,
  action,
  footer,
  example,
  exampleLabel = "Example",
  className,
}: FirstRunStateProps) {
  return (
    <Card className={cn("overflow-hidden p-0", className)}>
      <div
        className={cn(
          "flex flex-col gap-8 p-6 md:p-8",
          example && "lg:flex-row lg:items-center lg:gap-10",
        )}
      >
        {/* ── Explanation + the one action ─────────────────────────────── */}
        <div className="flex min-w-0 flex-col gap-4 lg:flex-1">
          {icon && (
            <div className="grid size-11 place-items-center rounded-xl border border-border bg-primary/10 text-primary">
              {icon}
            </div>
          )}
          <div className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {description}
            </p>
          </div>
          {action && <div className="flex flex-wrap items-center gap-3">{action}</div>}
          {footer && <div className="text-xs text-muted-foreground">{footer}</div>}
        </div>

        {/* ── What you'll end up with ─────────────────────────────────── */}
        {example && (
          <div className="min-w-0 lg:max-w-md lg:flex-1">
            <div className="mb-2 flex items-center gap-2">
              <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {exampleLabel}
              </span>
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-2">
              {example}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
