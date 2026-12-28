import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, LogIn, LogOut, BedDouble } from "lucide-react";
import { BookingStatusBadge } from "@/components/domain/status-badge";
import { Money } from "@/components/domain/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addDays } from "@/lib/calendar";
import { cn } from "@/lib/utils";
import { staysOn, type DashboardBooking } from "@/lib/dashboard-day";

export type { DashboardBooking };

const longDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

const shortDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });

/** "Today", "Tomorrow", "Yesterday", or the weekday. */
function dayName(day: string, today: string) {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day === addDays(today, -1)) return "Yesterday";
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
}

const dayHref = (day: string, today: string) => (day === today ? "/dashboard" : `/dashboard?day=${day}`);

function StayList({
  title,
  icon,
  tone,
  stays,
  showPayout,
  empty,
}: {
  title: string;
  icon: React.ReactNode;
  tone: string;
  stays: DashboardBooking[];
  showPayout: boolean;
  empty: string;
}) {
  return (
    <section className="min-w-0">
      <h3 className="mb-2 flex items-center gap-2 px-1 text-sm font-semibold">
        <span className={cn("flex size-7 items-center justify-center rounded-lg [&_svg]:size-4", tone)}>{icon}</span>
        {title}
        <span className="rounded-full bg-[var(--foreground)]/8 px-2 py-0.5 text-xs font-medium tabular">
          {stays.length}
        </span>
      </h3>
      {stays.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--input)] px-3 py-4 text-center text-sm text-[var(--muted-foreground)]">
          {empty}
        </p>
      ) : (
        <ul className="space-y-2">
          {stays.map((s) => (
            <li key={s.id}>
              <Link
                href={`/bookings/${s.id}`}
                className="block rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2.5 transition-all hover:-translate-y-px hover:border-[var(--brand)]/50 hover:shadow-[var(--shadow-md)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{s.unit || "—"}</p>
                    <p className="truncate text-sm text-[var(--muted-foreground)]">
                      {s.guest ?? "Guest not named"} · <span className="text-xs">{s.number}</span>
                    </p>
                  </div>
                  <BookingStatusBadge status={s.status} />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]">
                  <span className="tabular">
                    {shortDay(s.checkIn)} – {shortDay(s.checkOut)}
                  </span>
                  {showPayout && <Money amount={s.payout} className="font-medium text-[var(--foreground)]" />}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The dashboard's bookings for one day - today unless ?day= says otherwise:
 * who arrives, who leaves and who stays. Today, tomorrow and the day after
 * are a click away, and the arrows and the date field reach any other day.
 */
export function DashboardBookings({
  day,
  today,
  stays,
  showPayout,
}: {
  day: string;
  today: string;
  stays: DashboardBooking[];
  showPayout: boolean;
}) {
  const { arriving, leaving, staying } = staysOn(stays, day);
  const quick = [today, addDays(today, 1), addDays(today, 2)];

  return (
    <Card>
      <CardHeader className="gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2">
            <CalendarDays className="size-4" />
            Bookings · {dayName(day, today)}
          </CardTitle>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">{longDay(day)}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Today, tomorrow, the day after */}
          <nav aria-label="Choose a day" className="inline-flex rounded-xl bg-[var(--secondary)] p-1">
            {quick.map((d, i) => (
              <Link
                key={d}
                href={dayHref(d, today)}
                scroll={false}
                aria-current={d === day ? "date" : undefined}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-sm font-medium transition-all",
                  d === day
                    ? "bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-sm)]"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                )}
              >
                {i === 0 ? "Today" : i === 1 ? "Tomorrow" : "Day after"}
              </Link>
            ))}
          </nav>

          {/* One day back or on, or any date */}
          <div className="flex items-center gap-1">
            <Button asChild variant="outline" size="icon" className="size-9">
              <Link href={dayHref(addDays(day, -1), today)} scroll={false} aria-label="Previous day" title="Previous day">
                <ChevronLeft />
              </Link>
            </Button>
            <form action="/dashboard" className="flex items-center gap-1">
              <Input
                type="date"
                name="day"
                defaultValue={day}
                aria-label="Go to date"
                className="h-9 w-[9.5rem]"
              />
              <Button type="submit" variant="outline" size="sm" className="h-9">
                Go
              </Button>
            </form>
            <Button asChild variant="outline" size="icon" className="size-9">
              <Link href={dayHref(addDays(day, 1), today)} scroll={false} aria-label="Next day" title="Next day">
                <ChevronRight />
              </Link>
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="grid gap-5 md:grid-cols-3">
        <StayList
          title="Check-in"
          icon={<LogIn />}
          tone="bg-[var(--success)]/12 text-[var(--success)]"
          stays={arriving}
          showPayout={showPayout}
          empty="No arrivals"
        />
        <StayList
          title="Check-out"
          icon={<LogOut />}
          tone="bg-[var(--brand)]/15 text-[#c2522a]"
          stays={leaving}
          showPayout={showPayout}
          empty="No departures"
        />
        <StayList
          title="Staying"
          icon={<BedDouble />}
          tone="bg-[var(--secondary)] text-[var(--foreground)]/70"
          stays={staying}
          showPayout={showPayout}
          empty="Nobody in between"
        />
      </CardContent>
    </Card>
  );
}
