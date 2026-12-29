import { parseAirbnbReservationPage } from "@/lib/airbnb/reservation-page";
import { plausible, type AirbnbGuestCount } from "@/lib/airbnb/reservation-email";

/**
 * The guest count on an Airbnb reservation's page, as the "D|R|P for Airbnb"
 * extension sends it without anyone checking: so stricter than the reading
 * staff confirm on /bookings/from-airbnb. The code must be the one in the
 * page's address when it has one, and the adults must be counted as adults
 * ("2 adults"), not read from a "4 guests" that may be the listing's limit.
 */
export function guestsOnReservationPage(text: string, url: string | null): AirbnbGuestCount | null {
  if (!/\b\d{1,2}\s+adults?\b/i.test(text)) return null;
  const page = parseAirbnbReservationPage(text, url);
  const inUrl = url?.match(/\b(HM[A-Z0-9]{8})\b/)?.[1] ?? null;
  const code = inUrl ?? page.code;
  if (!code || !/^HM[A-Z0-9]{8}$/.test(code) || page.adults === null) return null;
  const count = { code, adults: page.adults, children: page.children ?? 0, infants: page.infants ?? 0 };
  return plausible(count) ? count : null;
}

/** "2 adults, 1 child" */
export function describeGuests(c: { adults: number; children: number; infants: number }): string {
  const part = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : null);
  return [part(c.adults, "adult", "adults"), part(c.children, "child", "children"), part(c.infants, "infant", "infants")]
    .filter(Boolean)
    .join(", ");
}
