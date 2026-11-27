import * as React from "react";
import { cn } from "@/shared/utils";

interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  label?: string;
}

const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, checked, onCheckedChange, label, id, disabled, ...props }, ref) => {
    const itemId = id ?? label ? `checkbox-${String(label).toLowerCase().replace(/\s+/g, "-")}` : undefined;

    return (
      <label
        htmlFor={itemId}
        className={cn(
          "flex cursor-pointer items-center gap-2 rounded-lg border border-input bg-white/[0.02] px-3 py-2 text-sm font-medium transition-all duration-200",
          checked
            ? "border-primary/40 bg-primary/10 text-foreground"
            : "hover:border-border-strong hover:bg-white/[0.05]",
          disabled && "cursor-not-allowed opacity-50",
          className,
        )}
      >
        <input
          ref={ref}
          id={itemId}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onCheckedChange?.(e.target.checked)}
          className="h-4 w-4 shrink-0 rounded border-input bg-transparent accent-primary"
          {...props}
        />
        {label && <span>{label}</span>}
      </label>
    );
  },
);
Checkbox.displayName = "Checkbox";

export { Checkbox };
