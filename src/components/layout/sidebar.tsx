"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as Icons from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { can, ROLE_LABELS, type Role } from "@/lib/auth/rbac";
import { Logo } from "./logo";
import type { NavSection } from "./nav";

function Icon({ name, className }: { name: string; className?: string }) {
  const Component = (Icons as unknown as Record<string, React.ComponentType<{ className?: string }>>)[
    name
  ];
  return Component ? <Component className={className} /> : null;
}

export function Sidebar({
  sections,
  role,
  userName,
  signOutAction,
  badges = {},
  showChangePassword = true,
  tone = "light",
}: {
  sections: NavSection[];
  role: Role;
  userName: string;
  signOutAction: () => Promise<void>;
  /** Counts shown beside nav items, keyed by href (e.g. unread notifications). */
  badges?: Record<string, number>;
  /** Off in the owner portal while owners sign in by link only. */
  showChangePassword?: boolean;
  /** "dark": the staff portal's navy sidebar; "light": the owner portal's. */
  tone?: "light" | "dark";
}) {
  const dark = tone === "dark";
  const t = dark
    ? {
        aside: "border-[var(--sidebar-border)] bg-[var(--sidebar)] text-[var(--sidebar-foreground)]",
        section: "text-[var(--sidebar-muted)]/70",
        item: "text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-foreground)]",
        active: "bg-[var(--sidebar-active)] font-medium text-[var(--sidebar-foreground)]",
        footer: "border-[var(--sidebar-border)]",
        footerButton:
          "text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-foreground)]",
        role: "text-[var(--sidebar-muted)]",
      }
    : {
        aside: "border-[var(--border)] bg-[var(--card)]",
        section: "text-[var(--muted-foreground)]/80",
        item: "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]",
        active: "bg-[var(--accent)] font-medium text-[var(--foreground)]",
        footer: "border-[var(--border)]",
        footerButton: "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]",
        role: "text-[var(--muted-foreground)]",
      };
  const initials =
    userName
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join("") || "?";

  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);

  // Close the drawer whenever the route changes on mobile.
  React.useEffect(() => setOpen(false), [pathname]);

  const visible = sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => can(role, item.capability) && !(role && item.hideFor?.includes(role))),
    }))
    .filter((section) => section.items.length > 0);

  // The deepest item containing the current page is the active one, so a
  // portal's home (/portal/owner) does not light up on every page under it.
  const hrefs = visible.flatMap((section) => section.items.map((item) => item.href));
  const activeHref = hrefs
    .filter((href) => pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];
  const isActive = (href: string) => href === activeHref;

  const nav = (
    <nav className="flex h-full flex-col">
      <div className="px-5 pb-5 pt-6">
        {dark ? (
          <Logo variant="white" className="justify-start bg-transparent" imageClassName="w-32" priority />
        ) : (
          <Logo imageClassName="w-32" priority />
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-4">
        {visible.map((section) => (
          <div key={section.label} className="mb-5">
            <p className={cn("px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em]", t.section)}>
              {section.label}
            </p>
            <ul className="space-y-0.5">
              {section.items.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    // Dynamic routes are not fully prefetched by default.
                    // Forcing it means the next page is already in flight
                    // before the click, so navigation feels immediate even
                    // when the server round trip is not.
                    prefetch
                    className={cn(
                      "group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                      isActive(item.href) ? t.active : t.item
                    )}
                    aria-current={isActive(item.href) ? "page" : undefined}
                  >
                    {/* The gold bar marks the page you are on */}
                    {isActive(item.href) && (
                      <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-[var(--brand)]" />
                    )}
                    <Icon
                      name={item.icon}
                      className={cn("size-[18px] shrink-0", isActive(item.href) && "text-[var(--brand)]")}
                    />
                    <span className="truncate">{item.label}</span>
                    {(badges[item.href] ?? 0) > 0 && (
                      <span
                        className="ml-auto min-w-5 rounded-full bg-[var(--destructive)] px-1.5 py-0.5 text-center text-[10px] font-semibold leading-none text-[var(--destructive-foreground)]"
                        aria-label={`${badges[item.href]} unread`}
                      >
                        {badges[item.href]! > 99 ? "99+" : badges[item.href]}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className={cn("border-t p-3", t.footer)}>
        <div className="mb-2 flex min-w-0 items-center gap-3 px-1 py-1">
          <span
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-semibold text-[var(--brand-foreground)]"
          >
            {initials}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{userName}</p>
            <p className={cn("truncate text-xs", t.role)}>{ROLE_LABELS[role]}</p>
          </div>
        </div>
        {showChangePassword && (
          <Button
            asChild
            variant="ghost"
            size="sm"
            className={cn("w-full justify-start", t.footerButton)}
          >
            <Link href="/auth/set-password">
              <Icons.KeyRound className="size-4" />
              Change password
            </Link>
          </Button>
        )}
        <form action={signOutAction}>
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            className={cn("w-full justify-start", t.footerButton)}
          >
            <Icons.LogOut className="size-4" />
            Sign out
          </Button>
        </form>
      </div>
    </nav>
  );

  return (
    <>
      {/* Mobile top bar */}
      <div
        className={cn(
          "sticky top-0 z-30 flex items-center gap-2 border-b px-3 py-2 backdrop-blur-md lg:hidden",
          dark
            ? "border-[var(--sidebar-border)] bg-[var(--sidebar)]/95 text-[var(--sidebar-foreground)]"
            : "border-[var(--border)] bg-[var(--card)]/90"
        )}
      >
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setOpen(true)}
          aria-label="Open navigation"
          className={cn(dark && "hover:bg-[var(--sidebar-hover)]")}
        >
          <Icons.Menu className="size-5" />
        </Button>
        {dark ? (
          <Logo variant="white" className="bg-transparent" imageClassName="w-16" />
        ) : (
          <Logo imageClassName="w-16" />
        )}
      </div>

      {open && (
        <div
          className="fixed inset-0 z-40 bg-[oklch(0.2_0.03_265/0.5)] backdrop-blur-[2px] lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-64 border-r shadow-[var(--shadow-lg)] transition-transform duration-200 lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0 lg:shadow-none",
          t.aside,
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        {nav}
      </aside>
    </>
  );
}
