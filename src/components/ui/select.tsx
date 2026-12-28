import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Native select. Server Actions post plain form data, so a native control is
 * both simpler and more reliable on mobile than a scripted listbox.
 */
const Select = React.forwardRef<HTMLSelectElement, React.ComponentProps<"select">>(
  ({ className, children, ...props }, ref) => (
    <div className="relative">
      <select
        ref={ref}
        className={cn(
          "flex h-10 w-full cursor-pointer appearance-none rounded-lg border border-[var(--input)] bg-[var(--card)] px-3 py-1 pr-9 text-sm shadow-[var(--shadow-xs)] transition-[border-color,box-shadow]",
          "hover:border-[var(--muted-foreground)]/40",
          "focus-visible:border-[var(--ring)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--ring)]/15",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-foreground)]" />
    </div>
  )
);
Select.displayName = "Select";

export { Select };
