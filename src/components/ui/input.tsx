import * as React from "react";
import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      className={cn(
        "flex h-10 w-full rounded-lg border border-[var(--input)] bg-[var(--card)] px-3 py-1 text-sm shadow-[var(--shadow-xs)] transition-[border-color,box-shadow]",
        "hover:border-[var(--muted-foreground)]/40",
        "file:border-0 file:bg-transparent file:text-sm file:font-medium",
        "placeholder:text-[var(--muted-foreground)]",
        "focus-visible:border-[var(--ring)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--ring)]/15",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";

export { Input };
