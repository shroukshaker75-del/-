import { cn } from "@/shared/utils";

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <div className={cn("flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between", className)}>
      <div className="flex min-w-0 flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">
          <span className="text-gradient">{title}</span>
        </h1>
        {description && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {/* `flex-wrap` + `min-w-0` matter on phones: a header with two action
          buttons (e.g. "Refresh" + "Add Slot to Queue") has an intrinsic width
          wider than a 320px screen, which pushed the whole page into sideways
          scroll. Wrapping lets the actions stack instead. The title column gets
          `min-w-0` so a long single-word title can't force overflow either. */}
      {actions && (
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}
