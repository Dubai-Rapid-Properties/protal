import Link from "next/link";
import { BellRing, Check, Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireCapability } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { Callout, Field, FieldGrid, Money, PageHeader } from "@/components/domain/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BookingStatusBadge, ChannelBadge, IncidentStatusBadge } from "@/components/domain/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatDateTime } from "@/lib/dates";
import { INCIDENT_CATEGORY, SALES_CHANNEL, type IncidentCategory } from "@/lib/labels";
import { BookingActions, DeleteBookingButton } from "./booking-actions";
import { GuestDialog } from "./guest-dialog";
import { KeptPayoutDialog } from "./kept-payout-dialog";
import { MoveDialog } from "./move-dialog";
import { SplitDialog } from "./split-dialog";
import { PriceDialog } from "./price-dialog";
import { readRatePeriods, nightsIn } from "@/lib/rate-periods";
import { RequestsDialog } from "./requests-dialog";
import { StayDialog } from "./stay-dialog";
import { TimesDialog } from "./times-dialog";

export const metadata = { title: "Booking" };

/** The day before a YYYY-MM-DD date. */
function dayBefore(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export default async function BookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ price?: string }>;
}) {
  const { id } = await params;
  const { price } = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();

  const supabase = await createClient();
  const [profile, { data: b }] = await Promise.all([
    requireCapability("bookings.view"),
    supabase
      .from("bookings")
      .select(
        "*, guests(id, full_name, email, phone, nationality, passport_number), units(id, unit_number, airbnb_ical_url, properties(name))"
      )
      .eq("id", id)
      .maybeSingle(),
  ]);
  if (!b) notFound();
  const canSeeIncidents = can(profile.role, "incidents.view");
  const canManage = can(profile.role, "bookings.manage");
  const movable = canManage && ["inquiry", "tentative", "confirmed", "checked_in"].includes(b.status);
  const [{ data: unitOwner }, { data: incidents }, { data: otherUnits }, { data: requestsDoneBy }] = await Promise.all([
    supabase.from("v_units_overview").select("owner_id, owner_name").eq("id", b.unit_id).maybeSingle(),
    canSeeIncidents
      ? supabase
          .from("guest_incidents")
          .select("id, occurred_on, category, description, charge_aed, status")
          .eq("booking_id", b.id)
          .order("occurred_on", { ascending: false })
      : Promise.resolve({ data: null }),
    // Where the stay can be moved to
    movable
      ? supabase
          .from("v_units_overview")
          .select("id, unit_number, property_name")
          .eq("is_active", true)
          .in("operating_mode", ["short_term", "both"])
          .order("property_name")
          .order("unit_number")
      : Promise.resolve({ data: null }),
    // Who pressed Done on the special requests alarm
    b.special_requests_done_by
      ? supabase.from("profiles").select("full_name").eq("id", b.special_requests_done_by).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const unitLabel = `${b.units?.properties?.name ?? ""} · ${b.units?.unit_number ?? ""}`;
  // Airbnb's calendar feed carries no guest count; imports store a placeholder.
  const guestCount = !b.guest_count_known ? "Not provided by Airbnb's calendar" : [
    `${b.adults} adult${b.adults === 1 ? "" : "s"}`,
    b.children ? `${b.children} child${b.children === 1 ? "" : "ren"}` : null,
    b.infants ? `${b.infants} infant${b.infants === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Bookings", href: "/bookings" }, { label: b.booking_number }]}
        title={b.guests?.full_name ?? b.booking_number}
        description={`${b.booking_number} · ${unitLabel}`}
        actions={
          <>
            {canManage && (
              <BookingActions bookingId={b.id} status={b.status} websiteRequest={!!b.website_ref && b.status === "tentative"} />
            )}
            {canManage &&
              can(profile.role, "bookings.revenue") &&
              ["inquiry", "tentative", "confirmed", "cancelled"].includes(b.status) && (
                <KeptPayoutDialog
                  bookingId={b.id}
                  cancelled={b.status === "cancelled"}
                  payout={b.status !== "cancelled" || b.payout_kept ? Number(b.payout_expected_aed) || 0 : 0}
                />
              )}
            {profile.role === "super_admin" && (
              <DeleteBookingButton
                bookingId={b.id}
                bookingNumber={b.booking_number}
                reimported={Boolean(b.ical_uid && b.units?.airbnb_ical_url)}
              />
            )}
          </>
        }
      />

      <div className="mb-5 flex flex-wrap gap-2">
        <BookingStatusBadge status={b.status} />
        <ChannelBadge channel={b.channel} />
        {b.ical_uid && <Badge variant="muted">Synced from Airbnb calendar</Badge>}
      </div>

      {b.imported_without_permit && b.status !== "cancelled" && (
        <div className="mb-5">
          <Callout tone="danger" title="Imported without a valid DET permit">
            This Airbnb reservation was recorded so its nights stay blocked, but the unit
            had no valid DET permit for the check-in date. Add or renew the permit before
            the guest arrives.
          </Callout>
        </div>
      )}

      {b.status === "cancelled" && (
        <div className="mb-5">
          <Callout tone="warning" title={`Cancelled on ${formatDate(b.cancelled_on)}`}>
            {b.cancellation_reason || "No reason recorded."}
            {b.payout_kept && can(profile.role, "bookings.revenue") && (
              <>
                {" "}The channel still pays <Money amount={b.payout_expected_aed} />: it goes to the
                owner&apos;s income on {formatDate(b.check_out)}.
              </>
            )}
          </Callout>
        </div>
      )}

      {(b.special_requests || (canManage && !["cancelled", "no_show", "checked_out"].includes(b.status))) && (
        <Card
          className={
            b.special_requests && !b.special_requests_done_at
              ? "mb-5 border-2 border-[var(--warning)]"
              : "mb-5"
          }
        >
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <BellRing className="size-4" />
                Special requests
              </CardTitle>
              <p className="text-xs text-[var(--muted-foreground)]">
                Rings for super admins and housekeeping from 10:00 the day before check-in until
                someone presses Done.
              </p>
            </div>
            {canManage && <RequestsDialog bookingId={b.id} requests={b.special_requests} />}
          </CardHeader>
          <CardContent className="text-sm">
            {b.special_requests ? (
              <>
                <p className="whitespace-pre-line text-base font-medium">{b.special_requests}</p>
                <p className="mt-2 flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
                  {b.special_requests_done_at ? (
                    <>
                      <Check className="size-3.5" />
                      Done {formatDateTime(b.special_requests_done_at)}
                      {requestsDoneBy?.full_name && ` by ${requestsDoneBy.full_name}`}
                    </>
                  ) : (
                    <>Not done yet · the alarm rings from 10:00 on {formatDate(dayBefore(b.check_in))}</>
                  )}
                </p>
              </>
            ) : (
              <p className="text-[var(--muted-foreground)]">
                None. Add one (crib, spare sheets ...) and the team is reminded before the guest arrives.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
            <CardTitle className="text-base">Stay</CardTitle>
            <div className="flex gap-2">
              {movable && (
                <MoveDialog
                  bookingId={b.id}
                  synced={Boolean(b.ical_uid)}
                  units={(otherUnits ?? [])
                    .filter((u) => u.id !== b.unit_id)
                    .map((u) => ({ id: u.id!, label: `${u.property_name} · ${u.unit_number}` }))}
                />
              )}
              {movable && (b.nights ?? 0) > 1 && (
                <SplitDialog
                  bookingId={b.id}
                  synced={Boolean(b.ical_uid)}
                  stay={{ checkIn: b.check_in, checkOut: b.check_out }}
                  currentUnitId={b.unit_id}
                  units={(otherUnits ?? []).map((u) => ({ id: u.id!, label: `${u.property_name} · ${u.unit_number}` }))}
                />
              )}
              {movable && (
                <TimesDialog bookingId={b.id} checkInTime={b.check_in_time} checkOutTime={b.check_out_time} />
              )}
              {/* A stay synced from the Airbnb calendar follows Airbnb's dates */}
              {canManage &&
                !b.ical_uid &&
                b.status !== "cancelled" &&
                b.status !== "no_show" && (
                  <StayDialog
                    bookingId={b.id}
                    stay={{
                      checkIn: b.check_in,
                      checkOut: b.check_out,
                      adults: b.adults,
                      children: b.children,
                      infants: b.infants,
                    }}
                  />
                )}
            </div>
          </CardHeader>
          <CardContent>
            <FieldGrid columns={2}>
              <Field label="Unit">
                {b.units ? (
                  <Link href={`/units/${b.units.id}`} className="hover:underline">
                    {unitLabel}
                  </Link>
                ) : (
                  "—"
                )}
              </Field>
              <Field label="Owner">
                {unitOwner?.owner_id ? (
                  <Link href={`/owners/${unitOwner.owner_id}`} className="hover:underline">
                    {unitOwner.owner_name}
                  </Link>
                ) : (
                  "—"
                )}
              </Field>
              <Field label="Nights">{b.nights}</Field>
              <Field label="Check-in">
                {formatDate(b.check_in)}
                {b.check_in_time
                  ? ` · ${b.check_in_time.slice(0, 5)}${b.check_in_time.slice(0, 5) < "15:00" ? " (early)" : ""}`
                  : " · from 15:00"}
              </Field>
              <Field label="Check-out">
                {formatDate(b.check_out)}
                {b.check_out_time
                  ? ` · ${b.check_out_time.slice(0, 5)}${b.check_out_time.slice(0, 5) > "12:00" ? " (late)" : ""}`
                  : " · by 12:00"}
              </Field>
              <Field label="Guests">{guestCount}</Field>
              <Field label="Channel">
                {SALES_CHANNEL[b.channel]}
                {b.external_booking_id && ` · ${b.external_booking_id}`}
              </Field>
              <Field label="DET permit at booking">{b.permit_number_at_booking ?? "—"}</Field>
            </FieldGrid>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
            <CardTitle className="text-base">Guest</CardTitle>
            {can(profile.role, "bookings.manage") && (
              <GuestDialog bookingId={b.id} isAirbnb={b.channel === "airbnb"} guest={b.guests} />
            )}
          </CardHeader>
          <CardContent>
            <FieldGrid columns={2}>
              <Field label="Name">{b.guests?.full_name ?? "—"}</Field>
              <Field label="Phone">{b.guests?.phone ?? "—"}</Field>
              <Field label="Email">{b.guests?.email ?? "—"}</Field>
              <Field label="Nationality">{b.guests?.nationality ?? "—"}</Field>
              <Field label="Passport">{b.guests?.passport_number ?? "—"}</Field>
            </FieldGrid>
          </CardContent>
        </Card>

        {/* What the stay earns: not for housekeeping */}
        {can(profile.role, "bookings.revenue") && (
          <Card className="lg:col-span-2">
            <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
              <CardTitle className="text-base">Price</CardTitle>
              {can(profile.role, "bookings.manage") && (
                <PriceDialog
                  bookingId={b.id}
                  isAirbnb={b.channel === "airbnb"}
                  needsGuest={!b.guests}
                  priced={Number(b.gross_total_aed) > 0 || Number(b.payout_expected_aed) > 0}
                  defaultOpen={price === "1"}
                  current={{
                    accommodation: Number(b.accommodation_aed),
                    cleaning: Number(b.cleaning_fee_aed),
                    extra: Number(b.extra_fees_aed),
                    tourism: Number(b.tourism_dirham_aed),
                    commission: Number(b.channel_commission_aed),
                    payout: Number(b.payout_expected_aed),
                  }}
                  stay={{ checkIn: b.check_in, checkOut: b.check_out, nights: b.nights ?? 0 }}
                  ratePeriods={readRatePeriods(b.rate_periods)}
                />
              )}
            </CardHeader>
            <CardContent>
              <FieldGrid columns={3}>
                <Field label="Nightly rate"><Money amount={b.nightly_rate_aed} /></Field>
                <Field label="Accommodation"><Money amount={b.accommodation_aed} /></Field>
                <Field label="Cleaning fee"><Money amount={b.cleaning_fee_aed} /></Field>
                <Field label="Other fees"><Money amount={b.extra_fees_aed} /></Field>
                <Field label="Tourism Dirham"><Money amount={b.tourism_dirham_aed} /></Field>
                <Field label="Channel commission"><Money amount={b.channel_commission_aed} /></Field>
                <Field label="Guest pays">
                  {/* Priced with the Airbnb payout alone: the guest total is not known yet. */}
                  {Number(b.gross_total_aed) > 0 || !Number(b.payout_expected_aed) ? (
                    <Money amount={b.gross_total_aed} className="font-semibold" />
                  ) : (
                    "—"
                  )}
                </Field>
                <Field label={b.channel === "airbnb" ? 'Payout (Airbnb "Amount")' : "Expected payout"}>
                  <Money amount={b.payout_expected_aed} />
                </Field>
                <Field label="Damage deposit"><Money amount={b.damage_deposit_aed} /></Field>
              </FieldGrid>
              {readRatePeriods(b.rate_periods).length > 0 && (
                <div className="mt-4 space-y-1 border-t border-[var(--border)] pt-3 text-sm">
                  <div className="text-xs font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                    Rates by date
                  </div>
                  {readRatePeriods(b.rate_periods).map((p) => (
                    <div key={p.from} className="flex justify-between gap-4">
                      <span>
                        {formatDate(p.from)} – {formatDate(p.to)} · {nightsIn(p)} nights
                      </span>
                      <span className="tabular">
                        <Money amount={p.rate} /> a night
                      </span>
                    </div>
                  ))}
                  <p className="text-xs text-[var(--muted-foreground)]">
                    The other nights share the rest of the accommodation total. Statements count each night at its rate.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Notes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <p className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">From the guest</p>
              <p className="whitespace-pre-line">{b.guest_message || "—"}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">Internal</p>
              <p className="whitespace-pre-line">{b.internal_notes || "—"}</p>
            </div>
          </CardContent>
        </Card>

        {canSeeIncidents && (
          <Card className="lg:col-span-3">
            <CardHeader className="flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="text-base">Guest incidents</CardTitle>
                <p className="text-xs text-[var(--muted-foreground)]">Mess, damage, smoking ... Staff only, never shown to the owner.</p>
              </div>
              {can(profile.role, "incidents.report") && (
                <Button asChild variant="outline" size="sm">
                  <Link href={`/incidents/new?booking=${b.id}`}>
                    <Plus className="size-4" />
                    Report incident
                  </Link>
                </Button>
              )}
            </CardHeader>
            <CardContent className="text-sm">
              {!incidents?.length ? (
                <p className="text-[var(--muted-foreground)]">None reported for this stay.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {incidents.map((i) => (
                    <li key={i.id} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <Link href={`/incidents/${i.id}`} className="font-medium hover:underline">
                          {INCIDENT_CATEGORY[i.category as IncidentCategory] ?? i.category}
                        </Link>
                        <p className="truncate text-xs text-[var(--muted-foreground)]">
                          {formatDate(i.occurred_on)} · {i.description}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {i.charge_aed != null && <Money amount={i.charge_aed} />}
                        <IncidentStatusBadge status={i.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
