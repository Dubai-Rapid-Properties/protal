import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/database.types";
import { deliver, getVapidKeys, type PushMessage } from "./stay-alarms";

type Client = SupabaseClient<Database>;

/** Rings each time the alarm goes off; one ring every two minutes (the scheduler's pace). */
export const REFUND_ALARM_RINGS = 3;
export const REFUND_ALARM_EVERY_HOURS = 2;

export type RefundRing = {
  subscription_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  ring: number;
  claims: number;
  total_aed: number | string;
  owed: string | null;
};

const aed = (n: number | string) =>
  `AED ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The phone notification: how much is waiting and for whom. */
export function refundAlarmMessage(r: Pick<RefundRing, "ring" | "claims" | "total_aed" | "owed">): PushMessage {
  return {
    title: `Refunds to pay: ${r.claims} claim${r.claims === 1 ? "" : "s"} · ${aed(r.total_aed)}`,
    body: `${r.owed ?? ""}${r.owed ? ". " : ""}Rings every ${REFUND_ALARM_EVERY_HOURS} hours until marked Refunded (${r.ring}/${REFUND_ALARM_RINGS}).`,
    // The same tag: each ring replaces the last notification and, as a new
    // notification (public/sw.js), rings again - on iPhone too.
    tag: "refund-alarm",
    url: "/refunds",
  };
}

/**
 * Refund claims waiting to be paid back (0080): three rings, two minutes
 * apart, every two hours, to the phones of company_settings.refund_alarm_ids
 * (Jasko), until every claim is marked Refunded or Declined. The two-minute
 * scheduler (/api/cron/stay-alarms) calls this; the database says when a ring
 * is due.
 */
export async function pushRefundAlarm(admin: Client) {
  const { data, error } = await admin.rpc("refund_alarm_pushes", {});
  if (error) throw new Error(error.message);
  // The generated types leave function results untyped; this is its row.
  const rows = (data ?? []) as unknown as RefundRing[];
  if (rows.length === 0) return { ring: 0, sent: 0 };

  const keys = await getVapidKeys(admin);
  const results = await Promise.all(
    rows.map((r) =>
      deliver(admin, keys, { id: r.subscription_id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth }, refundAlarmMessage(r))
    )
  );
  return { ring: rows[0].ring, sent: results.filter((r) => r === "sent").length };
}
