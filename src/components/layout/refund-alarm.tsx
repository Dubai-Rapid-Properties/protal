"use client";

import * as React from "react";
import Link from "next/link";
import { BellRing, HandCoins } from "lucide-react";
import { noteIfStale, portalIsStale } from "@/lib/stale-client";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/dates";
import { getRefundAlarm, type RefundAlarm } from "@/app/(staff)/alarm-actions";
import { useRingBurst } from "./alarm-sound";

const POLL_MS = 60_000;
/** A tab opened late in the two hours does not ring for them. */
const RING_WITHIN_MS = 30 * 60_000;

const aed = (n: number) => `AED ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * For the people who pay refunds back (company_settings.refund_alarm_ids,
 * Jasko; the layout renders it for them alone). While any claim is waiting
 * the banner stays, and every two hours the alarm rings three times - here
 * and on the phone (0080) - until the claims are marked Refunded or Declined
 * on the Refunds page. There is no silence button.
 */
export function RefundAlarmBanner() {
  const [alarm, setAlarm] = React.useState<RefundAlarm | null>(null);
  /* The two hours to ring for: set on each load, null once the first half hour is over */
  const [due, setDue] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (portalIsStale()) return;
    try {
      const next = await getRefundAlarm();
      setAlarm(next);
      setDue(next && Date.now() - Date.parse(next.cycleAt) < RING_WITHIN_MS ? next.cycleAt : null);
    } catch (err) {
      // Keep the last state; the next poll tries again (stale-client.ts).
      noteIfStale(err);
    }
  }, []);

  React.useEffect(() => {
    load();
    const timer = window.setInterval(load, POLL_MS);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const { soundBlocked } = useRingBurst(due, 3, "drp-refund-alarm");

  if (!alarm) return null;

  return (
    <div
      role="alert"
      className="sticky top-0 z-40 mb-4 rounded-lg border-2 border-[var(--warning)] bg-[var(--background)] p-3 shadow-lg print:hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold">
          <BellRing className="size-5 animate-bounce" />
          Refunds to pay: {alarm.claims} claim{alarm.claims === 1 ? "" : "s"} · {aed(alarm.totalAed)}
        </p>
        <div className="flex items-center gap-3">
          {soundBlocked && (
            <span className="text-xs text-[var(--muted-foreground)]">Click anywhere to turn the alarm sound on</span>
          )}
          <Button asChild size="sm">
            <Link href="/refunds">
              <HandCoins className="size-4" />
              Pay refunds
            </Link>
          </Button>
        </div>
      </div>
      <p className="mt-1 text-sm">
        {alarm.owed}
        {alarm.oldest && ` · waiting since ${formatDate(alarm.oldest)}`}
      </p>
      <p className="mt-1 text-xs text-[var(--muted-foreground)]">
        Rings 3 times every 2 hours until each claim is marked Refunded (or Declined).
      </p>
    </div>
  );
}
