import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import PostalMime from "postal-mime";
import { createAdminClient } from "@/lib/supabase/server";
import { plausible, readReservationEmail } from "@/lib/airbnb/reservation-email";
import { env } from "@/lib/env";

/**
 * An Airbnb reservation email, posted here raw by the Gmail Apps Script in
 * the inbox Airbnb writes to (scripts/airbnb-email.gs), or by the Worker's
 * email handler (worker.ts). Its guest count is kept by
 * confirmation code (airbnb_guest_counts, 0088) and written to the stay; a
 * stay the calendar feed has not brought in yet takes it when it arrives.
 *
 * Only the guest count is taken from an email: dates and money keep coming
 * from the calendar feed and the earnings file.
 *
 * Authenticated by AIRBNB_EMAIL_SECRET or CRON_SECRET.
 */
export const dynamic = "force-dynamic";

/**
 * A secret as pasted into a dashboard: spaces, line breaks and wrapping
 * quotes around it are not part of it.
 */
const clean = (value: string) => value.trim().replace(/^["']|["']$/g, "").trim();

/** CRON_SECRET (the Worker's email handler) or AIRBNB_EMAIL_SECRET (the Gmail script). */
function authorised(request: NextRequest): boolean {
  const header = request.headers.get("authorization") ?? "";
  const given = Buffer.from(clean(header.replace(/^Bearer\s+/i, "")));
  return [env.cronSecret, env.airbnbEmailSecret].some((secret) => {
    if (!secret) return false;
    const expected = Buffer.from(clean(secret));
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export async function POST(request: NextRequest) {
  if (!env.cronSecret && !env.airbnbEmailSecret) {
    return NextResponse.json({ ok: false, error: "no secret is configured" }, { status: 503 });
  }
  if (!authorised(request)) {
    // Lengths only, never the values: enough to tell a mistyped secret from a missing one.
    const header = request.headers.get("authorization") ?? "";
    console.log(
      `airbnb-email 401: sent ${clean(header.replace(/^Bearer\s+/i, "")).length} characters; ` +
        `AIRBNB_EMAIL_SECRET ${env.airbnbEmailSecret ? clean(env.airbnbEmailSecret).length : "not set"}`
    );
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const raw = await request.arrayBuffer();
  if (raw.byteLength === 0 || raw.byteLength > 5_000_000) {
    return NextResponse.json({ ok: false, error: "empty or too large" }, { status: 400 });
  }
  const email = await PostalMime.parse(raw);
  const from = email.from?.address ?? "";
  if (!/(^|[.@])airbnb\.com$/i.test(from)) {
    return NextResponse.json({ ok: true, skipped: `not from Airbnb (${from || "no sender"})` });
  }

  const count = readReservationEmail({ subject: email.subject, text: email.text, html: email.html });
  if (!count) return NextResponse.json({ ok: true, skipped: "no confirmation code and guest count" });
  if (!plausible(count)) return NextResponse.json({ ok: true, skipped: "guest count out of range", count });

  const admin = createAdminClient();
  const { error: keepError } = await admin.from("airbnb_guest_counts").upsert({
    code: count.code,
    adults: count.adults,
    children: count.children,
    infants: count.infants,
    subject: (email.subject ?? "").slice(0, 300) || null,
    received_at: new Date().toISOString(),
    applied_at: null,
  });
  if (keepError) return NextResponse.json({ ok: false, error: keepError.message }, { status: 500 });

  // The email is the latest word (an altered reservation changes the count),
  // so it is written over what the stay has.
  const { data: stays, error } = await admin
    .from("bookings")
    .update({
      adults: count.adults,
      children: count.children,
      infants: count.infants,
      guest_count_known: true,
    })
    .eq("channel", "airbnb")
    .eq("external_booking_id", count.code)
    .select("id");
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  if (stays?.length) {
    await admin.from("airbnb_guest_counts").update({ applied_at: new Date().toISOString() }).eq("code", count.code);
  }
  return NextResponse.json({ ok: true, ...count, stays: stays?.length ?? 0 });
}
