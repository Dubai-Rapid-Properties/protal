import * as React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { formatAED } from "@/lib/money";

/** Standard page heading with optional actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
  breadcrumb,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  breadcrumb?: { label: string; href?: string }[];
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {breadcrumb && breadcrumb.length > 0 && (
          <nav className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)]">
            {breadcrumb.map((crumb, i) => (
              <React.Fragment key={`${crumb.label}-${i}`}>
                {i > 0 && <ChevronRight aria-hidden className="size-3 opacity-60" />}
                {crumb.href ? (
                  <Link href={crumb.href} className="transition-colors hover:text-[var(--foreground)]">
                    {crumb.label}
                  </Link>
                ) : (
                  <span>{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        )}
        <h1 className="truncate text-2xl font-bold tracking-tight sm:text-[1.75rem]">{title}</h1>
        {description && (
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">{description}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Headline metric tile used across the dashboards. */
export function StatCard({
  label,
  value,
  sublabel,
  icon,
  tone = "default",
  href,
}: {
  label: string;
  value: React.ReactNode;
  sublabel?: string;
  icon?: React.ReactNode;
  tone?: "default" | "success" | "warning" | "danger" | "brand";
  href?: string;
}) {
  // The tone colours the icon's tile and a thin bar along the top.
  const toneStyle: Record<string, { bar: string; tile: string }> = {
    default: { bar: "", tile: "bg-[var(--secondary)] text-[var(--foreground)]/70" },
    success: { bar: "bg-[var(--success)]", tile: "bg-[var(--success)]/12 text-[var(--success)]" },
    warning: { bar: "bg-[var(--warning)]", tile: "bg-[var(--warning)]/18 text-[oklch(0.5_0.12_65)]" },
    danger: { bar: "bg-[var(--destructive)]", tile: "bg-[var(--destructive)]/12 text-[var(--destructive)]" },
    brand: { bar: "bg-[var(--brand)]", tile: "bg-[var(--brand)]/18 text-[oklch(0.5_0.09_75)]" },
  };
  const style = toneStyle[tone];

  const body = (
    <Card
      className={cn(
        "relative h-full overflow-hidden transition-all duration-200",
        href && "hover:-translate-y-0.5 hover:shadow-[var(--shadow-md)]"
      )}
    >
      {style.bar && <span aria-hidden className={cn("absolute inset-x-0 top-0 h-1", style.bar)} />}
      <CardContent className="flex items-start justify-between gap-3 p-3 sm:p-5">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted-foreground)] sm:text-xs">
            {label}
          </p>
          {/* Wraps rather than cuts off: a figure is no use as "AED 58,…". */}
          <p className="tabular mt-2 break-words text-xl font-bold leading-tight tracking-tight sm:text-[1.65rem]">
            {value}
          </p>
          {sublabel && (
            <p className="mt-1 text-xs leading-snug text-[var(--muted-foreground)]">{sublabel}</p>
          )}
        </div>
        {/* On a phone the two-up cards need every pixel for the figure. */}
        {icon && (
          <div className={cn("hidden size-10 shrink-0 items-center justify-center rounded-xl sm:flex [&_svg]:size-5", style.tile)}>
            {icon}
          </div>
        )}
      </CardContent>
    </Card>
  );

  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Money, right-aligned with tabular figures so columns line up. */
export function Money({
  amount,
  className,
  compact,
  muted,
}: {
  amount: number | string | null | undefined;
  className?: string;
  compact?: boolean;
  muted?: boolean;
}) {
  return (
    <span
      className={cn(
        "tabular whitespace-nowrap",
        muted && "text-[var(--muted-foreground)]",
        className
      )}
    >
      {formatAED(amount, { compact })}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--input)] bg-[var(--card)]/60 px-6 py-12 text-center">
      {icon && (
        <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-[var(--secondary)] text-[var(--muted-foreground)]">
          {icon}
        </div>
      )}
      <p className="font-semibold">{title}</p>
      {description && (
        <p className="mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Label/value pair used on every detail page. */
export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
        {label}
      </dt>
      <dd className="mt-0.5 truncate text-sm">{children ?? "—"}</dd>
    </div>
  );
}

export function FieldGrid({
  children,
  columns = 3,
}: {
  children: React.ReactNode;
  columns?: 2 | 3 | 4;
}) {
  const cols = {
    2: "sm:grid-cols-2",
    3: "sm:grid-cols-2 lg:grid-cols-3",
    4: "sm:grid-cols-2 lg:grid-cols-4",
  }[columns];

  return <dl className={cn("grid grid-cols-1 gap-4", cols)}>{children}</dl>;
}

/** Inline banner for warnings that need to be read, not dismissed. */
export function Callout({
  tone = "warning",
  title,
  children,
}: {
  tone?: "warning" | "danger" | "info";
  title: string;
  children?: React.ReactNode;
}) {
  const tones = {
    warning:
      "border-[var(--warning)]/40 bg-[var(--warning)]/10 text-[var(--foreground)]",
    danger:
      "border-[var(--destructive)]/40 bg-[var(--destructive)]/10 text-[var(--foreground)]",
    info: "border-[var(--border)] bg-[var(--muted)] text-[var(--foreground)]",
  };

  return (
    <div className={cn("rounded-lg border p-3 text-sm", tones[tone])}>
      <p className="font-medium">{title}</p>
      {children && (
        <div className="mt-1 text-[var(--muted-foreground)]">{children}</div>
      )}
    </div>
  );
}
