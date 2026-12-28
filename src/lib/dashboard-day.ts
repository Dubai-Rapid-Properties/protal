import type { Enums } from "@/lib/db/database.types";

/* The dashboard's bookings card (src/app/(staff)/dashboard): one day's stays. */

export interface DashboardBooking {
  id: string;
  number: string;
  guest: string | null;
  unit: string;
  checkIn: string;
  checkOut: string;
  payout: number | null;
  status: Enums<"booking_status">;
}

/** A `YYYY-MM-DD` from the address bar, or today. */
export function parseDay(value: string | undefined, today: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return today;
  // A real calendar day: 2026-02-30 would come back as 2 March.
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : today;
}

/** The day's stays: arriving that day, leaving that day, and staying over it. */
export function staysOn(stays: DashboardBooking[], day: string) {
  const byUnit = (a: DashboardBooking, b: DashboardBooking) => a.unit.localeCompare(b.unit);
  return {
    arriving: stays.filter((s) => s.checkIn === day).sort(byUnit),
    leaving: stays.filter((s) => s.checkOut === day).sort(byUnit),
    staying: stays.filter((s) => s.checkIn < day && s.checkOut > day).sort(byUnit),
  };
}
