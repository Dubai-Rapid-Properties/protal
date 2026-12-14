"use client";

import * as React from "react";
import { useActionState } from "react";
import { Plus, Split, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FormError } from "@/components/domain/form";
import { formatDate } from "@/lib/dates";
import { splitBooking, type ActionState } from "../actions";

const DAY = 86_400_000;
const nights = (from: string, to: string) =>
  from && to ? Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) : 0;
const addDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

function Submit({ disabled, pending }: { disabled: boolean; pending: boolean }) {
  return (
    <Button type="submit" disabled={pending || disabled}>
      {pending ? "Splitting…" : "Split stay"}
    </Button>
  );
}

const selectClass = "h-9 w-full rounded-md border border-[var(--input)] bg-transparent px-2 text-sm";

/**
 * Puts a guest up in several units, one after another: each part of the stay
 * on its unit. Each part is set by its unit and the day the guest leaves it;
 * the next part starts that day.
 */
export function SplitDialog({
  bookingId,
  synced,
  stay,
  currentUnitId,
  units,
}: {
  bookingId: string;
  /** From the unit's Airbnb calendar. */
  synced: boolean;
  stay: { checkIn: string; checkOut: string };
  currentUnitId: string;
  units: { id: string; label: string }[];
}) {
  const [open, setOpen] = React.useState(false);
  const submit = React.useMemo(() => splitBooking.bind(null, bookingId), [bookingId]);
  const [state, action, saving] = useActionState<ActionState, FormData>(submit, {});
  const [, startSaving] = React.useTransition();
  /**
   * Sent by hand: a form action resets the form afterwards, and after a refusal the
   * choices would look cleared while they are still set.
   */
  const send = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startSaving(() => action(data));
  };
  // Each part: its unit and the day the guest leaves it. The last leaves on the check-out day.
  const start = () => [
    { unitId: currentUnitId, leaves: "" },
    { unitId: "", leaves: stay.checkOut },
  ];
  const [parts, setParts] = React.useState(start);

  React.useEffect(() => {
    if (state.success) {
      toast.success(state.success);
      setOpen(false);
    }
  }, [state]);

  const rows = parts.map((p, i) => {
    const arrives = i === 0 ? stay.checkIn : parts[i - 1].leaves;
    const leaves = i === parts.length - 1 ? stay.checkOut : p.leaves;
    return { ...p, arrives, leaves, nights: nights(arrives, leaves) };
  });
  const problem = rows.some((r) => !r.unitId)
    ? "Choose a unit for each part."
    : rows.some((r) => !r.leaves || !r.arrives || r.nights < 1)
      ? "Each part needs at least one night, in order."
      : rows.some((r, i) => i > 0 && r.unitId === rows[i - 1].unitId)
        ? "Two parts in a row are on the same unit."
        : null;

  const set = (i: number, key: "unitId" | "leaves", value: string) =>
    setParts(parts.map((p, j) => (j === i ? { ...p, [key]: value } : p)));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setParts(start());
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Split className="size-4" />
          Split
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={send}>
          <DialogHeader>
            <DialogTitle>Split over several units</DialogTitle>
            <DialogDescription>
              For a guest put up in more than one unit, one after another. This booking becomes the first part
              and each later part its own booking, for the same guest. The price is shared by the nights; the
              calendar hold, turnover clean and income of each part go to its unit and owner.
              {synced &&
                " The Airbnb reservation stays on this unit's listing: its calendar sync skips it from now on, so a date change on Airbnb is entered here by hand. Block the dates on the other units' Airbnb listings."}
            </DialogDescription>
          </DialogHeader>

          <input
            type="hidden"
            name="parts"
            value={JSON.stringify(rows.map((r) => ({ unit_id: r.unitId, check_in: r.arrives, check_out: r.leaves })))}
          />

          <div className="my-4 space-y-3">
            <FormError message={state.error} />
            {rows.map((r, i) => {
              const last = i === rows.length - 1;
              return (
                <div key={i} className="rounded-lg border border-[var(--border)] p-3">
                  <div className="mb-2 flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                    <span>
                      Part {i + 1} · from {r.arrives ? formatDate(r.arrives) : "…"}
                      {r.nights > 0 && ` · ${r.nights} night${r.nights === 1 ? "" : "s"}`}
                    </span>
                    {rows.length > 2 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1"
                        aria-label={`Remove part ${i + 1}`}
                        onClick={() => {
                          const next = parts.filter((_, j) => j !== i);
                          // The new last part leaves on the check-out day.
                          next[next.length - 1] = { ...next[next.length - 1], leaves: stay.checkOut };
                          setParts(next);
                        }}
                      >
                        <X className="size-4" />
                      </Button>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-[1fr_11rem]">
                    <label className="space-y-1 text-xs">
                      Unit
                      <select
                        className={selectClass}
                        value={r.unitId}
                        onChange={(e) => set(i, "unitId", e.target.value)}
                        required
                      >
                        <option value="">Select a unit</option>
                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.label}
                            {u.id === currentUnitId ? " (booked)" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs">
                      Leaves on
                      {last ? (
                        <div className="flex h-9 items-center text-sm">{formatDate(stay.checkOut)} (check-out)</div>
                      ) : (
                        <input
                          type="date"
                          className={selectClass}
                          min={r.arrives ? addDays(r.arrives, 1) : stay.checkIn}
                          max={addDays(stay.checkOut, -1)}
                          value={r.leaves}
                          onChange={(e) => set(i, "leaves", e.target.value)}
                          required
                        />
                      )}
                    </label>
                  </div>
                </div>
              );
            })}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setParts([...parts.slice(0, -1), { unitId: "", leaves: "" }, parts[parts.length - 1]])}
            >
              <Plus className="size-4" />
              Add a unit
            </Button>
            {problem && <p className="text-xs text-[var(--muted-foreground)]">{problem}</p>}
          </div>
          <DialogFooter>
            <Submit disabled={!!problem} pending={saving} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
