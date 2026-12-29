import Link from "next/link";
import { Users } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { addDays } from "@/lib/calendar";
import { formatDate } from "@/lib/dates";
import { GuestCountForm } from "./guest-count-form";

/** How far ahead the list looks. */
const DAYS_AHEAD = 14;

/**
 * Stays arriving soon whose number of guests nobody has entered: the Airbnb
 * calendar feed carries none. Each Airbnb stay links to its reservation on
 * Airbnb, where the "D|R|P for Airbnb" extension reads the count and saves it
 * on its own; the count can also be typed in here.
 */
export async function GuestsMissing({ today }: { today: string }) {
  const supabase = await createClient();
  const until = addDays(today, DAYS_AHEAD);
  const [{ data }, { count: later }] = await Promise.all([
    supabase
      .from("bookings")
      .select("id, booking_number, channel, external_booking_id, check_in, check_out, guests(full_name), units(unit_number, properties(name))")
      .in("status", ["confirmed", "checked_in"])
      .eq("guest_count_known", false)
      .gte("check_out", today)
      .lte("check_in", until)
      .order("check_in")
      .limit(60),
    supabase
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .in("status", ["confirmed", "checked_in"])
      .eq("guest_count_known", false)
      .gt("check_in", until),
  ]);
  const rows = data ?? [];
  if (rows.length === 0 && !later) return null;

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Users className="size-4" />
          Guests missing
          <span className="text-sm font-normal text-[var(--muted-foreground)]">
            {rows.length} arriving in the next {DAYS_AHEAD} days{later ? `, ${later} later` : ""}
          </span>
        </CardTitle>
        <p className="text-sm text-[var(--muted-foreground)]">
          Open a stay on Airbnb and the D|R|P extension saves its guests on its own (or “Fill missing guest counts” in
          its menu does them all), or type the numbers here.
        </p>
      </CardHeader>
      <CardContent className="p-0">
        {rows.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-[var(--muted-foreground)]">
            Every stay in the next {DAYS_AHEAD} days has its guests.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {rows.map((b) => {
              const code = b.channel === "airbnb" ? b.external_booking_id : null;
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/bookings/${b.id}`} className="font-medium hover:underline">
                      {b.guests?.full_name ?? b.booking_number}
                    </Link>
                    <p className="text-xs text-[var(--muted-foreground)]">
                      {`${b.units?.properties?.name ?? ""} ${b.units?.unit_number ?? ""}`.trim()} ·{" "}
                      {formatDate(b.check_in)} → {formatDate(b.check_out)}
                      {code ? ` · ${code}` : ""}
                    </p>
                  </div>
                  {code && (
                    <a
                      href={`https://www.airbnb.com/hosting/reservations/details/${code}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-[var(--primary)] hover:underline"
                    >
                      Open on Airbnb ↗
                    </a>
                  )}
                  <GuestCountForm bookingId={b.id} />
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
