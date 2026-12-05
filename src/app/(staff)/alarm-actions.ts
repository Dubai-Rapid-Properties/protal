"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { getProfile, requireProfile } from "@/lib/auth/session";

export interface AirbnbBlockAlarm {
  bookingId: string;
  bookingNumber: string;
  unitId: string;
  unit: string;
  guest: string | null;
  checkIn: string;
  checkOut: string;
}

/**
 * Website bookings whose dates nobody has blocked on Airbnb yet (0037).
 * Super admins only; everyone else gets an empty list.
 */
export async function getAirbnbBlockAlarms(): Promise<AirbnbBlockAlarm[]> {
  // A background poll: it must never redirect. A server action that redirects takes the page it
  // was called from to the sign-in screen, so a session that has lapsed, or a database that is
  // slow for a moment, would move someone off the page they are working on.
  const profile = await getProfile();
  if (!profile?.is_active || profile.role !== "super_admin") return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc("pending_airbnb_blocks");
  // The generated types leave function results untyped; this is its row.
  const rows = (data ?? []) as unknown as {
    booking_id: string;
    booking_number: string;
    unit_id: string;
    unit_label: string;
    guest_name: string | null;
    check_in: string;
    check_out: string;
  }[];
  return rows.map((r) => ({
    bookingId: r.booking_id,
    bookingNumber: r.booking_number,
    unitId: r.unit_id,
    unit: r.unit_label,
    guest: r.guest_name,
    checkIn: r.check_in,
    checkOut: r.check_out,
  }));
}

/** "Done - blocked on Airbnb": stops the alarm for this booking. */
export async function markAirbnbBlocked(bookingId: string): Promise<{ error?: string }> {
  const profile = await requireProfile();
  if (profile.role !== "super_admin") return { error: "Only a super admin can do this." };
  if (!z.string().uuid().safeParse(bookingId).success) return { error: "Booking not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_airbnb_blocked", { p_booking_id: bookingId });
  if (error) return { error: error.message };
  revalidatePath(`/bookings/${bookingId}`);
  return {};
}

export interface StayAlarm {
  bookingId: string;
  bookingNumber: string;
  unitId: string;
  unit: string;
  guest: string | null;
  /**
   * "prepare": the guest arrives tomorrow; housekeeping gets the unit ready (0044).
   * "request": what the guest asked for (crib, spare sheets ...), from 10:00 the day before check-in (0079).
   */
  kind: "check_out" | "check_in" | "prepare" | "request";
  /** 1 = an hour ahead (or, for "prepare", from 16:00 the day before), 2 = on the time. */
  stage: 1 | 2;
  /** Dubai time of the check-out or check-in, e.g. "12:00". */
  dueAt: string;
  /** Check-in date, YYYY-MM-DD. */
  checkIn: string;
  /** The guest's special requests, on "request" and "prepare" rings. */
  note: string | null;
}

const STAY_ALARM_ROLES = new Set(["super_admin", "maintenance"]);

/**
 * Today's check-outs (rings 11:00 and 12:00) and check-ins (14:00 and 15:00),
 * Dubai time, that nobody has answered yet (0042), and for housekeeping,
 * tomorrow's check-ins from 16:00 (0044), and guests' special requests from
 * 10:00 the day before check-in (0079). Super admins and housekeeping only;
 * everyone else gets an empty list.
 */
export async function getStayAlarms(): Promise<StayAlarm[]> {
  // A background poll: it must never redirect (see getAirbnbBlockAlarms).
  const profile = await getProfile();
  if (!profile?.is_active || !STAY_ALARM_ROLES.has(profile.role)) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc("due_stay_alarms");
  // The generated types leave function results untyped; this is its row.
  const rows = (data ?? []) as unknown as {
    booking_id: string;
    booking_number: string;
    unit_id: string;
    unit_label: string;
    guest_name: string | null;
    kind: StayAlarm["kind"];
    stage: StayAlarm["stage"];
    due_at: string;
    check_in: string;
    note: string | null;
  }[];
  return rows.map((r) => ({
    bookingId: r.booking_id,
    bookingNumber: r.booking_number,
    unitId: r.unit_id,
    unit: r.unit_label,
    guest: r.guest_name,
    kind: r.kind,
    stage: r.stage,
    dueAt: r.due_at,
    checkIn: r.check_in,
    note: r.note,
  }));
}

const stayAlarmAck = z.object({
  bookingId: z.string().uuid(),
  kind: z.enum(["check_out", "check_in", "prepare", "request"]),
  stage: z.union([z.literal(1), z.literal(2)]),
});

/** "Done": stops this ring. The ring on the time still sounds after the hour-ahead one. */
export async function ackStayAlarm(alarm: Pick<StayAlarm, "bookingId" | "kind" | "stage">): Promise<{ error?: string }> {
  const profile = await requireProfile();
  if (!STAY_ALARM_ROLES.has(profile.role)) return { error: "Only a super admin or housekeeping can do this." };
  const parsed = stayAlarmAck.safeParse(alarm);
  if (!parsed.success) return { error: "Booking not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("ack_stay_alarm", {
    p_booking_id: parsed.data.bookingId,
    p_kind: parsed.data.kind,
    p_stage: parsed.data.stage,
  });
  if (error) return { error: error.message };
  return {};
}

export interface RefundAlarm {
  /** When the current two hours began: the portal rings three times once for each. */
  cycleAt: string;
  claims: number;
  totalAed: number;
  /** "Tara AED 120.00, Jasko AED 45.00" */
  owed: string | null;
  /** The earliest date paid among the waiting claims, YYYY-MM-DD. */
  oldest: string | null;
}

/**
 * Refund claims waiting to be paid back (0080), for the people the refund
 * alarm rings for (company_settings.refund_alarm_ids); null for everyone
 * else, and when nothing waits. Marking the claims Refunded stops it.
 */
export async function getRefundAlarm(): Promise<RefundAlarm | null> {
  // A background poll: it must never redirect (see getAirbnbBlockAlarms).
  const profile = await getProfile();
  if (!profile?.is_active) return null;
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_refund_alarm", {});
  // The generated types leave function results untyped; this is its row.
  const row = ((data ?? []) as unknown as {
    cycle_at: string;
    claims: number;
    total_aed: number | string;
    owed: string | null;
    oldest: string | null;
  }[])[0];
  if (!row) return null;
  return {
    cycleAt: row.cycle_at,
    claims: row.claims,
    totalAed: Number(row.total_aed),
    owed: row.owed,
    oldest: row.oldest,
  };
}
