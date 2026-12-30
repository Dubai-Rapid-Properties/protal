import { z } from "zod";
import { nightsBetween } from "@/lib/calendar";
import { TICKET_CATEGORIES } from "@/lib/labels";
import { INCIDENT_CATEGORIES } from "@/lib/incidents";
import { REFUND_PEOPLE } from "@/lib/refunds";

/**
 * What Claude proposes from a staff message, and what the Confirm button
 * sends. Claude never changes anything itself: it calls one of the propose_*
 * tools, the portal turns the call into a Proposal here, staff check it, and
 * Confirm runs the same server action the matching form uses, with the same
 * permission checks, validation and database rules.
 *
 * Claude refers to units and bookings by short references (U12, B3) taken
 * from the unit list and from find_bookings, never by database id, so a made
 * up reference is caught here instead of reaching a form.
 */

export const CHANNELS = [
  "direct", "airbnb", "booking_com", "vrbo", "expedia", "agoda", "tripadvisor", "other",
] as const;

export interface UnitRef {
  id: string;
  label: string;
  /** Holiday home: short stays can be booked on it. */
  shortStay: boolean;
}

export interface BookingRef {
  id: string;
  number: string;
  unitId: string;
  unitLabel: string;
  guest: string | null;
  checkIn: string;
  checkOut: string;
  status: string;
  adults: number;
  children: number;
  infants: number;
  /** Synced from the Airbnb calendar: its dates follow Airbnb. */
  synced: boolean;
  /** The fees kept when the nightly rate changes; null without bookings.revenue. */
  fees: { cleaning: number; extra: number; tourism: number; commission: number } | null;
}

export interface ProposalContext {
  units: Map<string, UnitRef>;
  bookings: Map<string, BookingRef>;
  today: string;
}

interface Base {
  /** Things staff should look at before confirming. */
  warnings: string[];
}

export type Proposal = Base &
  (
    | {
        kind: "new_booking";
        unitId: string;
        unitLabel: string;
        guestName: string;
        guestPhone: string | null;
        guestEmail: string | null;
        checkIn: string;
        checkOut: string;
        nights: number;
        nightlyRate: number;
        total: number;
        channel: (typeof CHANNELS)[number];
        status: "tentative" | "confirmed";
        adults: number;
        children: number;
        notes: string | null;
      }
    | {
        kind: "booking_dates";
        bookingId: string;
        bookingLabel: string;
        fromCheckIn: string;
        fromCheckOut: string;
        checkIn: string;
        checkOut: string;
        nights: number;
        adults: number;
        children: number;
        infants: number;
        /** A new nightly rate for the whole stay, or null to keep the price. */
        nightlyRate: number | null;
        fees: BookingRef["fees"];
      }
    | {
        kind: "cancel_booking";
        bookingId: string;
        bookingLabel: string;
        reason: string | null;
      }
    | {
        kind: "maintenance";
        unitId: string;
        unitLabel: string;
        ticketKind: "repair" | "complaint";
        category: string;
        priority: "low" | "medium" | "high" | "emergency";
        title: string;
        description: string | null;
        reportedBy: "staff" | "owner" | "tenant" | "guest";
      }
    | {
        kind: "refund";
        spentBy: (typeof REFUND_PEOPLE)[number];
        description: string;
        amount: number;
        spentOn: string;
      }
    | {
        kind: "incident";
        unitId: string;
        unitLabel: string;
        bookingId: string | null;
        bookingLabel: string | null;
        occurredOn: string;
        category: string;
        description: string;
        chargeAed: number | null;
      }
    | {
        kind: "move_booking";
        bookingId: string;
        bookingLabel: string;
        fromUnit: string;
        unitId: string;
        unitLabel: string;
      }
    | {
        kind: "block_dates";
        unitId: string;
        unitLabel: string;
        reason: "owner_stay" | "maintenance" | "blocked";
        startDate: string;
        endDate: string;
        note: string | null;
      }
    | {
        kind: "stay_times";
        bookingId: string;
        bookingLabel: string;
        checkInTime: string | null;
        checkOutTime: string | null;
      }
    | {
        kind: "special_requests";
        bookingId: string;
        bookingLabel: string;
        requests: string | null;
      }
    | {
        kind: "website_article";
        title: string;
        excerpt: string;
        body: string;
        category: string | null;
      }
  );

export type ProposalKind = Proposal["kind"];

// ---------------------------------------------------------------------------
// The tool inputs, as Claude sends them (strict tools hold it to these).
// ---------------------------------------------------------------------------

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (max: number) => z.string().trim().max(max);
const amount = z.number().min(0).max(10_000_000);

const inputs = {
  propose_new_booking: z.object({
    unit: z.string(),
    guest_name: text(160).min(2),
    guest_phone: text(30).nullable(),
    guest_email: text(160).nullable(),
    check_in: day,
    check_out: day,
    nightly_rate: amount.nullable(),
    total: amount.nullable(),
    channel: z.enum(CHANNELS),
    status: z.enum(["tentative", "confirmed"]),
    adults: z.number().int().min(1).max(30).nullable(),
    children: z.number().int().min(0).max(30).nullable(),
    notes: text(2000).nullable(),
  }),
  propose_booking_dates: z.object({
    booking: z.string(),
    check_in: day,
    check_out: day,
    nightly_rate: amount.nullable(),
  }),
  propose_cancel_booking: z.object({
    booking: z.string(),
    reason: text(300).nullable(),
  }),
  propose_maintenance_ticket: z.object({
    unit: z.string(),
    kind: z.enum(["repair", "complaint"]),
    category: z.string(),
    priority: z.enum(["low", "medium", "high", "emergency"]),
    title: text(150).min(3),
    description: text(4000).nullable(),
    reported_by: z.enum(["staff", "owner", "tenant", "guest"]),
  }),
  propose_refund_claim: z.object({
    spent_by: z.enum(REFUND_PEOPLE),
    description: text(500).min(2),
    amount: z.number().positive().max(999_999),
    spent_on: day,
  }),
  propose_incident: z.object({
    unit: z.string(),
    booking: z.string().nullable(),
    occurred_on: day,
    category: z.enum(INCIDENT_CATEGORIES as [string, ...string[]]),
    description: text(4000).min(3),
    charge_aed: amount.nullable(),
  }),
  propose_move_booking: z.object({
    booking: z.string(),
    unit: z.string(),
  }),
  propose_block_dates: z.object({
    unit: z.string(),
    reason: z.enum(["owner_stay", "maintenance", "blocked"]),
    start_date: day,
    end_date: day,
    note: text(300).nullable(),
  }),
  propose_stay_times: z.object({
    booking: z.string(),
    check_in_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
    check_out_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
  }),
  propose_special_requests: z.object({
    booking: z.string(),
    requests: text(1000).nullable(),
  }),
  propose_website_article: z.object({
    title: text(200).min(5),
    excerpt: text(400).min(10),
    body: text(20000).min(20),
    category: text(60).nullable(),
  }),
};

export type ProposeToolName = keyof typeof inputs;
export const PROPOSE_TOOLS = Object.keys(inputs) as ProposeToolName[];

export function isProposeTool(name: string): name is ProposeToolName {
  return name in inputs;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function realDay(value: string): boolean {
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** A tool call made into a Proposal, or the reason it cannot be one (sent back to Claude). */
export function toProposal(
  name: ProposeToolName,
  raw: unknown,
  ctx: ProposalContext
): { proposal: Proposal } | { error: string } {
  const parsed = inputs[name].safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: `Invalid ${issue?.path.join(".") || "input"}: ${issue?.message ?? "check the values"}` };
  }
  const unit = (ref: string) => ctx.units.get(ref.trim().toUpperCase());
  const booking = (ref: string) => ctx.bookings.get(ref.trim().toUpperCase());
  const label = (b: BookingRef) => `${b.number} · ${b.unitLabel}${b.guest ? ` · ${b.guest}` : ""}`;

  switch (name) {
    case "propose_new_booking": {
      const v = inputs.propose_new_booking.parse(raw);
      const u = unit(v.unit);
      if (!u) return { error: `Unknown unit ${v.unit}. Use a reference from the unit list.` };
      if (!realDay(v.check_in) || !realDay(v.check_out)) return { error: "Use real calendar dates." };
      if (v.check_out <= v.check_in) return { error: "Check-out must be after check-in." };
      const nights = nightsBetween(v.check_in, v.check_out);
      if (v.nightly_rate === null && v.total === null) {
        return { error: "The message gives no price. Ask for the nightly rate or the total." };
      }
      const warnings: string[] = [];
      const nightlyRate = v.nightly_rate ?? round2(v.total! / nights);
      const total = round2(nightlyRate * nights);
      if (v.nightly_rate !== null && v.total !== null && Math.abs(total - v.total) > 1) {
        warnings.push(
          `The message says AED ${v.total} in total, but ${nights} nights × AED ${v.nightly_rate} is AED ${total}.`
        );
      }
      if (v.nightly_rate === null) warnings.push(`Nightly rate worked out from the total: AED ${nightlyRate}.`);
      if (!u.shortStay) warnings.push(`${u.label} is not set up for short stays.`);
      if (v.check_in < ctx.today) warnings.push("The check-in date is in the past.");
      if (v.adults === null) warnings.push("The message does not say how many guests: 1 adult is entered.");
      return {
        proposal: {
          kind: "new_booking",
          unitId: u.id,
          unitLabel: u.label,
          guestName: v.guest_name,
          guestPhone: v.guest_phone || null,
          guestEmail: v.guest_email || null,
          checkIn: v.check_in,
          checkOut: v.check_out,
          nights,
          nightlyRate,
          total,
          channel: v.channel,
          status: v.status,
          adults: v.adults ?? 1,
          children: v.children ?? 0,
          notes: v.notes || null,
          warnings,
        },
      };
    }

    case "propose_booking_dates": {
      const v = inputs.propose_booking_dates.parse(raw);
      const b = booking(v.booking);
      if (!b) return { error: `Unknown booking ${v.booking}. Find it with find_bookings first.` };
      if (!realDay(v.check_in) || !realDay(v.check_out)) return { error: "Use real calendar dates." };
      if (v.check_out <= v.check_in) return { error: "Check-out must be after check-in." };
      if (b.synced) {
        return { error: `${b.number} is synced from the Airbnb calendar; its dates are changed on Airbnb.` };
      }
      if (b.status === "cancelled" || b.status === "no_show") return { error: `${b.number} is ${b.status}.` };
      const nights = nightsBetween(v.check_in, v.check_out);
      const warnings: string[] = [];
      const before = nightsBetween(b.checkIn, b.checkOut);
      if (v.nightly_rate === null && nights !== before) {
        warnings.push(`The stay goes from ${before} to ${nights} nights. The price is not changed: check it afterwards.`);
      }
      if (v.nightly_rate !== null && !b.fees) {
        warnings.push("You cannot see booking prices, so only the dates are changed.");
      }
      return {
        proposal: {
          kind: "booking_dates",
          bookingId: b.id,
          bookingLabel: label(b),
          fromCheckIn: b.checkIn,
          fromCheckOut: b.checkOut,
          checkIn: v.check_in,
          checkOut: v.check_out,
          nights,
          adults: b.adults,
          children: b.children,
          infants: b.infants,
          nightlyRate: b.fees ? v.nightly_rate : null,
          fees: b.fees,
          warnings,
        },
      };
    }

    case "propose_cancel_booking": {
      const v = inputs.propose_cancel_booking.parse(raw);
      const b = booking(v.booking);
      if (!b) return { error: `Unknown booking ${v.booking}. Find it with find_bookings first.` };
      if (!["inquiry", "tentative", "confirmed"].includes(b.status)) {
        return { error: `${b.number} is ${b.status.replace("_", " ")} and cannot be cancelled.` };
      }
      return {
        proposal: {
          kind: "cancel_booking",
          bookingId: b.id,
          bookingLabel: `${label(b)} · ${b.checkIn} → ${b.checkOut}`,
          reason: v.reason || null,
          warnings: ["The dates become free again. If the channel still pays, cancel from the booking page instead."],
        },
      };
    }

    case "propose_maintenance_ticket": {
      const v = inputs.propose_maintenance_ticket.parse(raw);
      const u = unit(v.unit);
      if (!u) return { error: `Unknown unit ${v.unit}. Use a reference from the unit list.` };
      if (!(TICKET_CATEGORIES[v.kind] as string[]).includes(v.category)) {
        return { error: `Category must be one of: ${TICKET_CATEGORIES[v.kind].join(", ")}.` };
      }
      return {
        proposal: {
          kind: "maintenance",
          unitId: u.id,
          unitLabel: u.label,
          ticketKind: v.kind,
          category: v.category,
          priority: v.priority,
          title: v.title,
          description: v.description || null,
          reportedBy: v.reported_by,
          warnings: [],
        },
      };
    }

    case "propose_refund_claim": {
      const v = inputs.propose_refund_claim.parse(raw);
      if (!realDay(v.spent_on)) return { error: "Use a real calendar date." };
      if (v.spent_on > ctx.today) return { error: "The date paid cannot be in the future." };
      return {
        proposal: {
          kind: "refund",
          spentBy: v.spent_by,
          description: v.description,
          amount: round2(v.amount),
          spentOn: v.spent_on,
          warnings: ["Add the receipt on the claim after saving it."],
        },
      };
    }

    case "propose_incident": {
      const v = inputs.propose_incident.parse(raw);
      const u = unit(v.unit);
      if (!u) return { error: `Unknown unit ${v.unit}. Use a reference from the unit list.` };
      if (!realDay(v.occurred_on)) return { error: "Use a real calendar date." };
      const b = v.booking ? booking(v.booking) : undefined;
      if (v.booking && !b) return { error: `Unknown booking ${v.booking}. Find it with find_bookings first.` };
      if (b && b.unitId !== u.id) return { error: `${b.number} is at ${b.unitLabel}, not ${u.label}.` };
      const warnings: string[] = [];
      if (v.occurred_on > ctx.today) warnings.push("The date is in the future.");
      return {
        proposal: {
          kind: "incident",
          unitId: u.id,
          unitLabel: u.label,
          bookingId: b?.id ?? null,
          bookingLabel: b ? label(b) : null,
          occurredOn: v.occurred_on,
          category: v.category,
          description: v.description,
          chargeAed: v.charge_aed,
          warnings,
        },
      };
    }

    case "propose_move_booking": {
      const v = inputs.propose_move_booking.parse(raw);
      const b = booking(v.booking);
      if (!b) return { error: `Unknown booking ${v.booking}. Find it with find_bookings first.` };
      const u = unit(v.unit);
      if (!u) return { error: `Unknown unit ${v.unit}. Use a reference from the unit list.` };
      if (u.id === b.unitId) return { error: `${b.number} is already at ${u.label}.` };
      if (b.status === "cancelled" || b.status === "no_show") return { error: `${b.number} is ${b.status.replace("_", " ")}.` };
      const warnings: string[] = [];
      if (!u.shortStay) warnings.push(`${u.label} is not set up for short stays.`);
      if (b.synced) warnings.push(`${b.number} stays on ${b.unitLabel}'s Airbnb listing; that calendar's sync skips it from now on.`);
      return {
        proposal: { kind: "move_booking", bookingId: b.id, bookingLabel: label(b), fromUnit: b.unitLabel, unitId: u.id, unitLabel: u.label, warnings },
      };
    }

    case "propose_block_dates": {
      const v = inputs.propose_block_dates.parse(raw);
      const u = unit(v.unit);
      if (!u) return { error: `Unknown unit ${v.unit}. Use a reference from the unit list.` };
      if (!realDay(v.start_date) || !realDay(v.end_date)) return { error: "Use real calendar dates." };
      if (v.end_date <= v.start_date) return { error: "The end date must be after the start date." };
      const warnings: string[] = [];
      if (v.start_date < ctx.today) warnings.push("The block starts in the past.");
      return {
        proposal: {
          kind: "block_dates",
          unitId: u.id,
          unitLabel: u.label,
          reason: v.reason,
          startDate: v.start_date,
          endDate: v.end_date,
          note: v.note || null,
          warnings,
        },
      };
    }

    case "propose_stay_times": {
      const v = inputs.propose_stay_times.parse(raw);
      const b = booking(v.booking);
      if (!b) return { error: `Unknown booking ${v.booking}. Find it with find_bookings first.` };
      return {
        proposal: { kind: "stay_times", bookingId: b.id, bookingLabel: label(b), checkInTime: v.check_in_time, checkOutTime: v.check_out_time, warnings: [] },
      };
    }

    case "propose_special_requests": {
      const v = inputs.propose_special_requests.parse(raw);
      const b = booking(v.booking);
      if (!b) return { error: `Unknown booking ${v.booking}. Find it with find_bookings first.` };
      return {
        proposal: { kind: "special_requests", bookingId: b.id, bookingLabel: label(b), requests: v.requests || null, warnings: [] },
      };
    }

    case "propose_website_article": {
      const v = inputs.propose_website_article.parse(raw);
      return {
        proposal: {
          kind: "website_article",
          title: v.title,
          excerpt: v.excerpt,
          body: v.body,
          category: v.category,
          warnings: ["Confirm publishes it on the website for everyone to read: check the wording first."],
        },
      };
    }
  }
}

// ---------------------------------------------------------------------------
// What Confirm sends: the fields each form posts to its server action.
// ---------------------------------------------------------------------------

export function newBookingFields(p: Extract<Proposal, { kind: "new_booking" }>): Record<string, string> {
  return {
    unitId: p.unitId,
    channel: p.channel,
    status: p.status,
    checkIn: p.checkIn,
    checkOut: p.checkOut,
    adults: String(p.adults),
    children: String(p.children),
    infants: "0",
    guestName: p.guestName,
    guestPhone: p.guestPhone ?? "",
    guestEmail: p.guestEmail ?? "",
    nightlyRate: String(p.nightlyRate),
    internalNotes: p.notes ?? "",
  };
}

export function stayFields(p: Extract<Proposal, { kind: "booking_dates" }>): Record<string, string> {
  return {
    checkIn: p.checkIn,
    checkOut: p.checkOut,
    adults: String(p.adults),
    children: String(p.children),
    infants: String(p.infants),
  };
}

/** The price at the new nightly rate, keeping the booking's fees; null when the price stays. */
export function priceFields(p: Extract<Proposal, { kind: "booking_dates" }>): Record<string, string> | null {
  if (p.nightlyRate === null || !p.fees) return null;
  return {
    accommodation: String(round2(p.nightlyRate * p.nights)),
    cleaningFee: String(p.fees.cleaning),
    extraFees: String(p.fees.extra),
    tourismDirham: String(p.fees.tourism),
    channelCommission: String(p.fees.commission),
  };
}

export function cancelFields(p: Extract<Proposal, { kind: "cancel_booking" }>): Record<string, string> {
  return { bookingId: p.bookingId, transition: "cancel", reason: p.reason ?? "" };
}

export function ticketFields(p: Extract<Proposal, { kind: "maintenance" }>): Record<string, string> {
  return {
    unitId: p.unitId,
    kind: p.ticketKind,
    category: p.category,
    priority: p.priority,
    title: p.title,
    description: p.description ?? "",
    reportedBy: p.reportedBy,
  };
}

export function refundFields(p: Extract<Proposal, { kind: "refund" }>): Record<string, string> {
  return { spentBy: p.spentBy, description: p.description, amount: String(p.amount), spentOn: p.spentOn };
}

export function incidentFields(p: Extract<Proposal, { kind: "incident" }>): Record<string, string> {
  return {
    unitId: p.unitId,
    bookingId: p.bookingId ?? "",
    occurredOn: p.occurredOn,
    category: p.category,
    description: p.description,
    chargeAed: p.chargeAed === null ? "" : String(p.chargeAed),
    status: "open",
  };
}

export function articleFields(p: Extract<Proposal, { kind: "website_article" }>): Record<string, string> {
  return { title: p.title, excerpt: p.excerpt, body: p.body, category: p.category ?? "", image: "", date: "" };
}

export function moveFields(p: Extract<Proposal, { kind: "move_booking" }>): Record<string, string> {
  return { unitId: p.unitId };
}

export function blockFields(p: Extract<Proposal, { kind: "block_dates" }>): Record<string, string> {
  return { unitId: p.unitId, reason: p.reason, startDate: p.startDate, endDate: p.endDate, note: p.note ?? "" };
}

export function timesFields(p: Extract<Proposal, { kind: "stay_times" }>): Record<string, string> {
  return { checkInTime: p.checkInTime ?? "", checkOutTime: p.checkOutTime ?? "" };
}

export function requestsFields(p: Extract<Proposal, { kind: "special_requests" }>): Record<string, string> {
  return { specialRequests: p.requests ?? "" };
}

