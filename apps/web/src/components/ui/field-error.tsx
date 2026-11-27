import { AlertCircle } from "lucide-react";
import { cn } from "@/shared/utils";

/**
 * Inline validation message for a single form field.
 *
 * Renders nothing when there is no message, so a caller can pass a possibly
 * undefined value straight through. The icon is decorative — the message text
 * carries the meaning, and the field itself owns `aria-invalid` and
 * `aria-describedby`.
 */
export function FieldError({
  id,
  message,
  className,
}: {
  id?: string;
  message?: string;
  className?: string;
}) {
  if (!message) return null;
  return (
    <p
      id={id}
      className={cn("flex items-start gap-1.5 text-xs text-destructive", className)}
    >
      <AlertCircle className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}
