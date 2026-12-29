import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireCapability } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/domain/shared";
import { Card, CardContent } from "@/components/ui/card";
import { addDays, dubaiToday } from "@/lib/calendar";
import { formatDate } from "@/lib/dates";
import { GuestCountForm } from "./guest-count-form";

export const metadata = { title: "Guests missing" };

/** Airbnb host pages on the site where the team is signed in (airbnb.com sends Dubai to airbnb.ae, signed out). */
const AIRBNB_HOST = "https://www.airbnb.co.uk";

/** Stays arriving within this many days are marked as soon. */
const SOON_DAYS = 14;

/**
 * Upcoming stays whose number of guests nobody has entered: the Airbnb
 * calendar feed carries none. Each Airbnb stay links to its reservation on
 * Airbnb, where the "D|R|P for Airbnb" extension reads the count and saves it
 * on its own; the count can also be typed in here.
 */
export default async function GuestsMissingPage() {
  await requireCapability("bookings.manage");
  const supabase = await createClient();
  const today = dubaiToday();
  const soon = addDays(today, SOON_DAYS);
  const { data } = await supabase
    .from("bookings")
    .select("id, booking_number, channel, external_booking_id, check_in, check_out, guests(full_name), units(unit_number, properties(name))")
    .in("status", ["confirmed", "checked_in"])
    .eq("guest_count_known", false)
    .gte("check_out", today)
    .order("check_in")
    .limit(500);
  const rows = data ?? [];
  const soonCount = rows.filter((b) => b.check_in <= soon).length;

  return (
    <>
      <PageHeader
        title="Guests missing"
        breadcrumb={[{ label: "Bookings", href: "/bookings" }, { label: "Guests missing" }]}
        description={
          rows.length
            ? `${rows.length} upcoming stays with no guest count, ${soonCount} arriving in the next ${SOON_DAYS} days. Open a stay on Airbnb and the D|R|P extension saves its guests on its own (or “Fill missing guest counts” in its menu does them all), or type the numbers here.`
            : undefined
        }
      />
      {rows.length === 0 ? (
        <EmptyState title="Every upcoming stay has its guests" description="New Airbnb stays appear here until their guests are known." />
      ) : (
        <Card>
          <CardContent className="p-0">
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
                        {`${b.units?.properties?.name ?? ""} ${b.units?.unit_number ?? ""}`.trim()} · {formatDate(b.check_in)} →{" "}
                        {formatDate(b.check_out)}
                        {code ? ` · ${code}` : ""}
                      </p>
                    </div>
                    {code && (
                      <a
                        href={`${AIRBNB_HOST}/hosting/reservations/details/${code}`}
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
          </CardContent>
        </Card>
      )}
    </>
  );
}
