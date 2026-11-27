import Link from "next/link";
import { AlertTriangle, Info, RefreshCw, XCircle } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ErrorDescription } from "@/shared/errors/guidance";

/**
 * Renders any API error as an actionable card: what happened, why, and the
 * next step — with a deep link and/or retry when the error is recoverable.
 * Never shows a bare status code.
 */
interface ErrorNoticeProps {
  error: ErrorDescription;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

export function ErrorNotice({
  error,
  onRetry,
  retryLabel = "Retry",
  className,
}: ErrorNoticeProps) {
  const Icon = error.severity === "warning" ? AlertTriangle : XCircle;
  const tone = error.severity === "warning" ? "text-amber-400" : "text-rose-400";
  const ring =
    error.severity === "warning" ? "border-amber-500/30" : "border-rose-500/30";
  // Only offer Retry when retrying can actually help — a "Complete
  // onboarding" error must not invite the user to hammer a doomed button.
  const showRetry = Boolean(onRetry) && error.retryable === true;

  return (
    <Card className={ring + (className ? ` ${className}` : "")} role="alert">
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <Icon className={`h-5 w-5 shrink-0 ${tone}`} />
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-sm font-medium">{error.title}</p>
            <p className="text-xs text-muted-foreground">{error.message}</p>
          </div>
        </div>

        {error.guidance && (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
            <span>{error.guidance}</span>
          </p>
        )}

        {(error.action || showRetry) && (
          <div className="flex flex-wrap items-center gap-2">
            {showRetry && onRetry && (
              <Button variant="outline" size="sm" onClick={onRetry}>
                <RefreshCw />
                {retryLabel}
              </Button>
            )}
            {error.action && (
              <Link
                href={error.action.href}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                {error.action.label}
              </Link>
            )}
          </div>
        )}

        {/* Machine code for support/debugging, quiet so it never shouts. */}
        <p className="font-mono text-[11px] text-muted-foreground/60">{error.code}</p>
      </CardContent>
    </Card>
  );
}
