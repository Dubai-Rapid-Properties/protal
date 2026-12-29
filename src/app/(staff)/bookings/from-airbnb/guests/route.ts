import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { describeGuests, guestsOnReservationPage } from "@/lib/airbnb/reservation-guests";
import { dubaiToday } from "@/lib/calendar";

/**
 * The "D|R|P for Airbnb" extension's guest counts.
 *
 * GET: the confirmation codes of upcoming Airbnb stays whose guests are not
 * known, soonest first, for the extension's "Fill missing guest counts",
 * which opens each reservation on Airbnb in turn.
 *
 * POST { u, t }: a reservation page's address and text, sent on their own
 * whenever staff have a reservation open on Airbnb. The adults, children and
 * infants go onto the Airbnb stay with that code; a stay the calendar feed
 * has not brought in yet takes them when it arrives (airbnb_guest_counts,
 * 0088).
 *
 * Runs as the signed-in staff member (their portal session cookie), so RLS
 * and bookings.manage apply, as on the price sync.
 */
const MAX_BODY = 200_000;

export type GuestsAnswer =
  | { status: "saved"; code: string; guests: string; stays: string[] }
  | { status: "unchanged"; code: string; guests: string; stays: string[] }
  | { status: "waiting"; code: string; guests: string }
  | { status: "skipped" | "signin" | "error"; message: string };

const answer = (body: GuestsAnswer | { status: "list"; codes: string[] }, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

function fromExtension(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  if (/^(chrome|moz|safari-web)-extension:\/\//.test(origin)) return true;
  return origin === new URL(request.url).origin;
}

async function staff() {
  let profile;
  try {
    profile = await getProfile();
  } catch {
    return answer({ status: "error", message: "The portal did not answer. Try again shortly." }, 503);
  }
  if (!profile) return answer({ status: "signin", message: "Sign in to the D|R|P portal in this browser to save guests." }, 401);
  if (!can(profile.role, "bookings.manage")) {
    return answer({ status: "skipped", message: "Your portal account cannot change bookings." }, 403);
  }
  return null;
}

export async function GET(request: Request) {
  if (!fromExtension(request)) return answer({ status: "error", message: "Only the D|R|P extension can ask here." }, 403);
  const refused = await staff();
  if (refused) return refused;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bookings")
    .select("external_booking_id")
    .eq("channel", "airbnb")
    .in("status", ["confirmed", "checked_in"])
    .eq("guest_count_known", false)
    .gte("check_out", dubaiToday())
    .not("external_booking_id", "is", null)
    .order("check_in")
    .limit(300);
  if (error) return answer({ status: "error", message: error.message }, 500);
  const codes = [...new Set((data ?? []).map((b) => b.external_booking_id!).filter((c) => /^HM[A-Z0-9]{8}$/.test(c)))];
  return answer({ status: "list", codes });
}

export async function POST(request: Request) {
  if (!fromExtension(request) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return answer({ status: "error", message: "Only the D|R|P extension can send guests here." }, 403);
  }
  const refused = await staff();
  if (refused) return refused;

  const raw = await request.text();
  if (raw.length > MAX_BODY) return answer({ status: "error", message: "The page sent too much." }, 413);
  let sent: { u?: unknown; t?: unknown };
  try {
    sent = JSON.parse(raw);
  } catch {
    return answer({ status: "error", message: "The page could not be read." }, 400);
  }
  const count = guestsOnReservationPage(
    typeof sent.t === "string" ? sent.t : "",
    typeof sent.u === "string" ? sent.u : null
  );
  if (!count) return answer({ status: "skipped", message: "No guest count on this page yet." });
  const guests = describeGuests(count);

  const supabase = await createClient();
  const { data: stays, error } = await supabase
    .from("bookings")
    .select("id, booking_number, adults, children, infants, guest_count_known")
    .eq("channel", "airbnb")
    .eq("external_booking_id", count.code);
  if (error) return answer({ status: "error", message: error.message }, 500);

  // Kept by code either way: a stay the feed brings in later takes it (0088).
  await createAdminClient()
    .from("airbnb_guest_counts")
    .upsert({
      code: count.code,
      adults: count.adults,
      children: count.children,
      infants: count.infants,
      subject: "Airbnb reservation page (D|R|P extension)",
      received_at: new Date().toISOString(),
      applied_at: stays?.length ? new Date().toISOString() : null,
    })
    .then(({ error: e }) => e && console.error("airbnb_guest_counts:", e.message));

  if (!stays?.length) return answer({ status: "waiting", code: count.code, guests });

  const toChange = stays.filter(
    (s) => !s.guest_count_known || s.adults !== count.adults || s.children !== count.children || s.infants !== count.infants
  );
  const names = stays.map((s) => s.booking_number);
  if (!toChange.length) return answer({ status: "unchanged", code: count.code, guests, stays: names });

  const { error: updateError } = await supabase
    .from("bookings")
    .update({ adults: count.adults, children: count.children, infants: count.infants, guest_count_known: true })
    .in(
      "id",
      toChange.map((s) => s.id)
    );
  if (updateError) return answer({ status: "error", message: updateError.message }, 500);
  revalidatePath("/bookings/guests-missing");
  for (const s of toChange) revalidatePath(`/bookings/${s.id}`);
  return answer({ status: "saved", code: count.code, guests, stays: names });
}
