/**
 * Reads the guest count from an Airbnb reservation email ("Reservation
 * confirmed - Anna arrives 23 Jan", "Reservation altered", "New booking"),
 * forwarded from the host's inbox to the portal (src/app/api/cron/airbnb-email).
 *
 * The calendar feed gives an Airbnb stay its dates and confirmation code but
 * never the number of guests; the email Airbnb sends the host has both. As
 * with the reservation page (reservation-page.ts), Airbnb words its emails in
 * several ways and changes them, so this looks for the code and for counted
 * words ("2 adults", "1 child", "3 guests") rather than for positions, and
 * gives up (null) when either is missing.
 */

export interface AirbnbGuestCount {
  code: string;
  adults: number;
  children: number;
  infants: number;
}

/** Visible text of an HTML email: tags, styles and entities out, one space between words. */
export function htmlText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|td|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&[a-z]+;/gi, " ")
    .replace(/[ \t\r\f\v]+/g, " ");
}

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

function counted(text: string, pattern: string): number | null {
  const m = text.match(new RegExp(`\\b(\\d{1,2}|${Object.keys(WORDS).join("|")})\\s+(?:${pattern})\\b`, "i"));
  if (!m) return null;
  return /^\d+$/.test(m[1]) ? Number(m[1]) : WORDS[m[1].toLowerCase()];
}

export function readReservationEmail(email: {
  subject?: string | null;
  text?: string | null;
  html?: string | null;
}): AirbnbGuestCount | null {
  const body = [email.subject ?? "", email.text ?? "", email.html ? htmlText(email.html) : ""].join("\n");
  // Airbnb confirmation codes: HM and eight letters or digits (HM2FWQAXSX).
  const code = body.match(/\b(HM[A-Z0-9]{8})\b/)?.[1];
  if (!code) return null;

  const adults = counted(body, "adults?");
  const children = counted(body, "child(?:ren)?|kids?");
  const infants = counted(body, "infants?|babies|baby");
  if (adults !== null) {
    return { code, adults, children: children ?? 0, infants: infants ?? 0 };
  }
  // "3 guests" with no breakdown: all counted as adults.
  const guests = counted(body, "guests?");
  if (guests !== null && guests > 0) return { code, adults: guests, children: 0, infants: 0 };
  return null;
}

/** Sane counts only: a misread number never reaches a booking. */
export function plausible(c: AirbnbGuestCount): boolean {
  return c.adults >= 1 && c.adults <= 30 && c.children <= 30 && c.infants <= 10;
}
