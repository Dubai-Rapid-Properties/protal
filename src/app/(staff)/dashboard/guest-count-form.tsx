"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { setGuestCount, type GuestCountState } from "../bookings/guest-count-actions";

const field =
  "h-8 w-14 rounded-md border border-[var(--input)] bg-transparent px-2 text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]";

/** Adults, children and infants for one stay, saved in place. */
export function GuestCountForm({ bookingId }: { bookingId: string }) {
  const [state, action, pending] = useActionState<GuestCountState, FormData>(setGuestCount, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="bookingId" value={bookingId} />
      <label className="flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
        Adults
        <input name="adults" type="number" min={0} max={30} defaultValue={2} required className={field} />
      </label>
      <label className="flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
        Children
        <input name="children" type="number" min={0} max={30} defaultValue={0} className={field} />
      </label>
      <label className="flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
        Infants
        <input name="infants" type="number" min={0} max={10} defaultValue={0} className={field} />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
      {state.error && <span className="text-xs text-[var(--destructive)]">{state.error}</span>}
    </form>
  );
}
