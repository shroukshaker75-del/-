import * as React from "react";
import { cn } from "@/shared/utils";

interface RadioGroupContextValue {
  value?: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
}

const RadioGroupContext = React.createContext<RadioGroupContextValue>({});

export interface RadioGroupProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "onChange"> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
}

const RadioGroup = React.forwardRef<HTMLDivElement, RadioGroupProps>(
  ({ className, value, defaultValue, onValueChange, disabled, ...props }, ref) => {
    const [uncontrolled, setUncontrolled] = React.useState(defaultValue ?? "");
    const isControlled = value !== undefined;
    const currentValue = isControlled ? value : uncontrolled;

    const handleChange = (next: string) => {
      if (!isControlled) setUncontrolled(next);
      onValueChange?.(next);
    };

    return (
      <RadioGroupContext.Provider value={{ value: currentValue, onChange: handleChange, disabled }}>
        <div ref={ref} className={cn("flex", className)} {...props} />
      </RadioGroupContext.Provider>
    );
  },
);
RadioGroup.displayName = "RadioGroup";

export interface RadioGroupItemProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange"> {
  value: string;
  id?: string;
}

const RadioGroupItem = React.forwardRef<HTMLInputElement, RadioGroupItemProps>(
  ({ className, value, id, ...props }, ref) => {
    const { value: groupValue, onChange, disabled } = React.useContext(RadioGroupContext);
    const checked = groupValue === value;
    const itemId = id ?? `radio-${value}`;

    return (
      <label
        htmlFor={itemId}
        className={cn(
          "flex cursor-pointer items-center justify-center rounded-lg border border-input bg-white/[0.02] px-3 py-2 text-sm font-medium transition-all duration-200",
          checked
            ? "border-primary/40 bg-primary/10 text-foreground shadow-[0_0_16px_-4px_color-mix(in_srgb,var(--primary)_40%,transparent)]"
            : "hover:border-border-strong hover:bg-white/[0.05]",
          disabled && "cursor-not-allowed opacity-50",
          className,
        )}
      >
        <input
          ref={ref}
          id={itemId}
          type="radio"
          value={value}
          checked={checked}
          disabled={disabled}
          onChange={(e) => {
            if (e.target.checked) onChange?.(value);
          }}
          className="sr-only"
          {...props}
        />
        <span>{value}</span>
      </label>
    );
  },
);
RadioGroupItem.displayName = "RadioGroupItem";

export { RadioGroup, RadioGroupItem };
