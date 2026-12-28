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

/** Which menu sections this browser keeps open (folded ones are left out). */
const OPEN_SECTIONS_KEY = "drp-nav-open";

const OPEN_SECTIONS_EVENT = "drp-nav-open-change";

/* The saved choice as an external store: read after hydration, shared by tabs. */
function subscribeOpenSections(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(OPEN_SECTIONS_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(OPEN_SECTIONS_EVENT, onChange);
  };
}

function savedOpenSections(): string | null {
  try {
    return window.localStorage.getItem(OPEN_SECTIONS_KEY);
  } catch {
    return null;
  }
}

function parseOpenSections(saved: string | null): string[] | null {
  try {
    const parsed: unknown = saved ? JSON.parse(saved) : null;
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string") : null;
  } catch {
    return null;
  }
}

const TONES = {
  // The staff portal: frosted glass over the page's soft colour wash.
  glass: {
    aside: "glass-panel lg:top-3 lg:m-3 lg:h-[calc(100dvh-1.5rem)] lg:rounded-2xl",
    topBar: "glass-panel border-b",
    section: "text-[var(--muted-foreground)]/80 hover:text-[var(--foreground)]",
    item: "text-[var(--foreground)]/75 hover:bg-white/60 hover:text-[var(--foreground)]",
    active:
      "bg-[var(--primary)] font-medium text-[var(--primary-foreground)] shadow-[var(--shadow-md)] hover:bg-[var(--primary)]",
    footer: "border-white/50",
    footerButton: "text-[var(--muted-foreground)] hover:bg-white/60 hover:text-[var(--foreground)]",
  },
  // The owner portal.
  light: {
    aside: "border-r border-[var(--border)] bg-[var(--card)]",
    topBar: "border-b border-[var(--border)] bg-[var(--card)]/90 backdrop-blur-md",
    section: "text-[var(--muted-foreground)]/80 hover:text-[var(--foreground)]",
    item: "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]",
    active: "bg-[var(--primary)] font-medium text-[var(--primary-foreground)] shadow-[var(--shadow-sm)]",
    footer: "border-[var(--border)]",
    footerButton: "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]",
  },
} as const;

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
  /** "glass": the staff portal's frosted sidebar; "light": the owner portal's. */
  tone?: keyof typeof TONES;
}) {
  const t = TONES[tone];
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

  /*
   * Sections fold away, so each person keeps open only what they use; the
   * choice is remembered in this browser. Until someone chooses, only the
   * first section is open. The section holding the current page always
   * shows. A menu of one section (the owner portal) does not fold.
   */
  const folds = visible.length > 1;
  const saved = React.useSyncExternalStore(subscribeOpenSections, savedOpenSections, () => null);
  const chosen = parseOpenSections(saved) ?? (visible[0] ? [visible[0].label] : []);
  const isOpen = (section: (typeof visible)[number]) =>
    !folds || chosen.includes(section.label) || section.items.some((item) => isActive(item.href));
  const toggle = (label: string) => {
    const next = chosen.includes(label) ? chosen.filter((l) => l !== label) : [...chosen, label];
    try {
      window.localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify(next));
    } catch {
      // Storage refused (private mode): the menu stays as it was.
    }
    window.dispatchEvent(new Event(OPEN_SECTIONS_EVENT));
  };

  const badge = (count: number, label: string) => (
    <span
      className="ml-auto min-w-5 rounded-full bg-[var(--destructive)] px-1.5 py-0.5 text-center text-[10px] font-semibold leading-none text-[var(--destructive-foreground)]"
      aria-label={label}
    >
      {count > 99 ? "99+" : count}
    </span>
  );

  const nav = (
    <nav className="flex h-full flex-col">
      <div className="px-5 pb-4 pt-6">
        <Logo variant="portal" imageClassName="w-40" priority />
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-3">
        {visible.map((section) => {
          const expanded = isOpen(section);
          const hidden = section.items.reduce((n, item) => n + (badges[item.href] ?? 0), 0);
          const listId = `nav-${section.label.toLowerCase().replace(/\W+/g, "-")}`;
          return (
            <div key={section.label} className="mb-1">
              {folds ? (
                <button
                  type="button"
                  onClick={() => toggle(section.label)}
                  aria-expanded={expanded}
                  aria-controls={listId}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-3 pb-1.5 pt-3 text-left text-[10px] font-semibold uppercase tracking-[0.12em] transition-colors",
                    t.section
                  )}
                >
                  <span className="flex-1">{section.label}</span>
                  {!expanded && hidden > 0 && badge(hidden, `${hidden} unread`)}
                  {!expanded && (
                    <span className="rounded-full bg-[var(--foreground)]/8 px-1.5 py-0.5 text-[10px] font-medium normal-case tracking-normal">
                      {section.items.length}
                    </span>
                  )}
                  <Icons.ChevronDown
                    aria-hidden
                    className={cn("size-3.5 transition-transform duration-200", !expanded && "-rotate-90")}
                  />
                </button>
              ) : (
                <p className={cn("px-3 pb-1.5 pt-3 text-[10px] font-semibold uppercase tracking-[0.12em]", t.section)}>
                  {section.label}
                </p>
              )}
              {/* Folding animates the row height; nothing moves for reduced motion */}
              <div
                id={listId}
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none",
                  expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                )}
                inert={!expanded}
              >
                <ul className="space-y-0.5 overflow-hidden">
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
                          "flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition-all",
                          isActive(item.href) ? t.active : t.item
                        )}
                        aria-current={isActive(item.href) ? "page" : undefined}
                      >
                        <Icon
                          name={item.icon}
                          className={cn("size-[18px] shrink-0", isActive(item.href) && "text-[var(--brand)]")}
                        />
                        <span className="truncate">{item.label}</span>
                        {(badges[item.href] ?? 0) > 0 && badge(badges[item.href]!, `${badges[item.href]} unread`)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          );
        })}
      </div>

      {/* The signed-in person, with password and sign out as icon buttons */}
      <div className={cn("flex items-center gap-2 border-t p-3", t.footer)}>
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-semibold text-[var(--brand-foreground)]"
        >
          {initials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{userName}</p>
          <p className="truncate text-xs text-[var(--muted-foreground)]">{ROLE_LABELS[role]}</p>
        </div>
        {showChangePassword && (
          <Button asChild variant="ghost" size="icon" className={cn("size-8", t.footerButton)}>
            <Link href="/auth/set-password" title="Change password" aria-label="Change password">
              <Icons.KeyRound className="size-4" />
            </Link>
          </Button>
        )}
        <form action={signOutAction}>
          <Button
            type="submit"
            variant="ghost"
            size="icon"
            title="Sign out"
            aria-label="Sign out"
            className={cn("size-8", t.footerButton)}
          >
            <Icons.LogOut className="size-4" />
          </Button>
        </form>
      </div>
    </nav>
  );

  return (
    <>
      {/* Mobile top bar */}
      <div className={cn("sticky top-0 z-30 flex items-center gap-2 px-3 py-2 lg:hidden", t.topBar)}>
        <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label="Open navigation">
          <Icons.Menu className="size-5" />
        </Button>
        <Logo variant="portal" imageClassName="w-24" />
      </div>

      {open && (
        <div
          className="fixed inset-0 z-40 bg-[oklch(0.2_0.03_265/0.35)] backdrop-blur-[2px] lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-64 shadow-[var(--shadow-lg)] transition-transform duration-200 lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0",
          tone === "light" && "lg:shadow-none",
          t.aside,
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        {nav}
      </aside>
    </>
  );
}
