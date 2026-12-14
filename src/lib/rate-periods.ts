/**
 * Nightly rates by dates within one stay (bookings.rate_periods, migration
 * 0083). A long stay can change rate part way through; nights in a period
 * are worth its rate, and the stay's other nights share what is left of the
 * accommodation total. Statements split the stay by these values.
 */

export type RatePeriod = {
  /** First night, yyyy-mm-dd. */
  from: string;
  /** Last night (the night before the next check-out), yyyy-mm-dd. */
  to: string;
  /** AED a night. */
  rate: number;
};

const DAY = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Nights from the first to the last, both counted. */
export function nightsIn(period: Pick<RatePeriod, "from" | "to">): number {
  return Math.round((toTime(period.to) - toTime(period.from)) / DAY) + 1;
}

/** The last night of a stay that checks out on `checkOut`. */
export function lastNight(checkOut: string): string {
  return new Date(toTime(checkOut) - DAY).toISOString().slice(0, 10);
}

/** What is wrong with these periods for a stay, or null. */
export function ratePeriodsError(periods: RatePeriod[], checkIn: string, checkOut: string): string | null {
  const last = lastNight(checkOut);
  for (const p of periods) {
    if (!ISO.test(p.from) || !ISO.test(p.to) || Number.isNaN(toTime(p.from)) || Number.isNaN(toTime(p.to)))
      return "Enter the first and last night of each rate.";
    if (p.to < p.from) return `The rate from ${p.from} ends before it starts.`;
    if (p.from < checkIn || p.to > last)
      return `Each rate must fall within the stay's nights (${checkIn} to ${last}).`;
    if (!(p.rate >= 0) || p.rate > 1_000_000) return "Enter each rate in AED a night.";
  }
  const sorted = [...periods].sort((a, b) => a.from.localeCompare(b.from));
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].from <= sorted[i - 1].to)
      return `The rates from ${sorted[i - 1].from} and ${sorted[i].from} overlap.`;
  }
  return null;
}

export type RateSummary = {
  periods: (RatePeriod & { nights: number; amount: number })[];
  /** What the nights with a rate come to. */
  ratedTotal: number;
  /** The stay's nights without a rate, and what each is worth from the rest of the total. */
  otherNights: number;
  otherRate: number;
};

export function summariseRates(
  periods: RatePeriod[],
  stayNights: number,
  accommodation: number
): RateSummary {
  const rows = periods.map((p) => {
    const nights = nightsIn(p);
    return { ...p, nights, amount: round2(nights * p.rate) };
  });
  const ratedTotal = round2(rows.reduce((s, r) => s + r.amount, 0));
  const ratedNights = rows.reduce((s, r) => s + r.nights, 0);
  const otherNights = Math.max(stayNights - ratedNights, 0);
  const otherRate = otherNights > 0 ? round2(Math.max(accommodation - ratedTotal, 0) / otherNights) : 0;
  return { periods: rows, ratedTotal, otherNights, otherRate };
}

/** The periods stored on a booking, read defensively. */
export function readRatePeriods(value: unknown): RatePeriod[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
    .map((p) => ({ from: String(p.from ?? ""), to: String(p.to ?? ""), rate: Number(p.rate) }))
    .filter((p) => ISO.test(p.from) && ISO.test(p.to) && Number.isFinite(p.rate));
}
