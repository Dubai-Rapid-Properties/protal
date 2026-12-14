"use client";

import * as React from "react";
import { useActionState } from "react";
import { Pencil, Plus, X } from "lucide-react";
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
import { FormError, TextField } from "@/components/domain/form";
import { formatAED } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { lastNight, nightsIn, summariseRates, type RatePeriod } from "@/lib/rate-periods";
import { updateBookingPrice, type ActionState } from "../actions";

function Submit({ pending }: { pending: boolean }) {
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Saving…" : "Save price"}
    </Button>
  );
}

const num = (v: string) => Number(v) || 0;
const str = (v: number | null | undefined) => (v ? String(v) : "");

export function PriceDialog({
  bookingId,
  isAirbnb,
  needsGuest,
  priced,
  defaultOpen = false,
  current,
  stay,
  ratePeriods = [],
}: {
  bookingId: string;
  isAirbnb: boolean;
  /** No guest on file yet (a stay imported from the Airbnb calendar). */
  needsGuest: boolean;
  /** Has a guest total or a payout already. */
  priced: boolean;
  /** Open on arrival (the "No price yet" link on the bookings list). */
  defaultOpen?: boolean;
  current: {
    accommodation: number;
    cleaning: number;
    extra: number;
    tourism: number;
    commission: number;
    payout: number;
  };
  /** The stay's dates, for rates by date. */
  stay: { checkIn: string; checkOut: string; nights: number };
  ratePeriods?: RatePeriod[];
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  // Airbnb's reservation panel shows only the total, so that is the quick way in.
  const [payoutOnly, setPayoutOnly] = React.useState(isAirbnb && current.accommodation === 0);
  const submit = React.useMemo(() => updateBookingPrice.bind(null, bookingId), [bookingId]);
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
  const [v, setV] = React.useState({
    accommodation: str(current.accommodation),
    cleaning: str(current.cleaning),
    extra: str(current.extra),
    tourism: str(current.tourism),
    commission: str(current.commission),
  });

  React.useEffect(() => {
    if (state.success) {
      toast.success(state.success);
      setOpen(false);
    }
  }, [state]);

  // Rates by date: kept as typed, sent as a list.
  const [rates, setRates] = React.useState(
    ratePeriods.map((p) => ({ from: p.from, to: p.to, rate: String(p.rate) }))
  );
  const [otherRate, setOtherRate] = React.useState("");
  const last = lastNight(stay.checkOut);
  const typedRates = rates
    .filter((r) => r.from && r.to && r.rate !== "" && r.to >= r.from)
    .map((r) => ({ from: r.from, to: r.to, rate: Number(r.rate) }));
  const summary = summariseRates(typedRates, stay.nights, num(v.accommodation));
  const setRate = (i: number, key: "from" | "to" | "rate", value: string) =>
    setRates(rates.map((r, j) => (j === i ? { ...r, [key]: value } : r)));

  const gross = num(v.accommodation) + num(v.cleaning) + num(v.extra) + num(v.tourism);
  const payout = gross - num(v.commission) - num(v.tourism);
  const field = (key: keyof typeof v) => ({
    value: v[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [key]: e.target.value }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant={priced ? "outline" : "default"}>
          <Pencil className="size-4" />
          {priced ? "Edit price" : "Enter price"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form onSubmit={send}>
          <DialogHeader>
            <DialogTitle>{priced ? "Edit price" : "Enter price"}</DialogTitle>
            <DialogDescription>
              {!isAirbnb
                ? "Owners never see these amounts."
                : payoutOnly
                  ? "The total Airbnb shows on the reservation (what D|R|P receives). Importing Airbnb's earnings CSV later fills in the full breakdown. Owners never see these amounts."
                  : "From the reservation in Airbnb: accommodation is the gross earnings minus the cleaning fee, commission is Airbnb's host service fee, and Tourism Dirham is the occupancy tax. Owners never see these amounts."}
            </DialogDescription>
          </DialogHeader>

          {isAirbnb && (
            <div className="mt-4 inline-flex rounded-lg border border-[var(--border)] p-0.5 text-sm" role="group">
              {[
                { value: true, label: "Airbnb total only" },
                { value: false, label: "Full breakdown" },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={payoutOnly === o.value}
                  onClick={() => setPayoutOnly(o.value)}
                  className={
                    payoutOnly === o.value
                      ? "rounded-md bg-[var(--primary)] px-3 py-1 text-[var(--primary-foreground)]"
                      : "rounded-md px-3 py-1 text-[var(--muted-foreground)]"
                  }
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}

          {payoutOnly ? (
            <div className="my-4 grid gap-4 sm:grid-cols-2">
              <FormError message={state.error} />
              <input type="hidden" name="mode" value="payout" />
              {needsGuest && (
                <TextField name="guestName" label="Guest name" wide placeholder="As on the reservation" />
              )}
              <TextField
                name="payout"
                label="Payout (AED)"
                type="number"
                step="0.01"
                min="0.01"
                required
                wide
                placeholder="e.g. 3682.06"
                defaultValue={current.payout ? String(current.payout) : ""}
              />
            </div>
          ) : (
          <div className="my-4 grid gap-4 sm:grid-cols-2">
            <FormError message={state.error} />
            {needsGuest && (
              <TextField name="guestName" label="Guest name" wide placeholder="As on the reservation" />
            )}
            <TextField name="accommodation" label="Accommodation total (AED)" type="number" step="0.01" min="0" required {...field("accommodation")} />
            <TextField name="cleaningFee" label="Cleaning fee (AED)" type="number" step="0.01" min="0" {...field("cleaning")} />
            <TextField name="extraFees" label="Other fees (AED)" type="number" step="0.01" min="0" {...field("extra")} />
            <TextField name="tourismDirham" label="Tourism Dirham (AED)" type="number" step="0.01" min="0" {...field("tourism")} />
            <TextField
              name="channelCommission"
              label={isAirbnb ? "Airbnb service fee (AED)" : "Channel commission (AED)"}
              type="number"
              step="0.01"
              min="0"
              {...field("commission")}
            />
            {stay.nights > 1 && (
              <div className="space-y-2 sm:col-span-2">
                <input type="hidden" name="ratePeriods" value={JSON.stringify(rates.map((r) => ({ ...r, rate: r.rate === "" ? null : Number(r.rate) })))} />
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Rates by date</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setRates([...rates, { from: "", to: "", rate: "" }])}
                  >
                    <Plus className="size-4" />
                    Add a rate
                  </Button>
                </div>
                {rates.length === 0 ? (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    For a stay whose rate changes part way through. Each statement then counts its nights at their rate.
                  </p>
                ) : (
                  <>
                    {rates.map((r, i) => {
                      const nights = r.from && r.to && r.to >= r.from ? nightsIn(r) : 0;
                      return (
                        <div key={i} className="grid grid-cols-[1fr_1fr_0.8fr_auto] items-end gap-2">
                          <label className="space-y-1 text-xs">
                            First night
                            <input
                              type="date"
                              className="h-9 w-full rounded-md border border-[var(--input)] bg-transparent px-2 text-sm"
                              min={stay.checkIn}
                              max={last}
                              value={r.from}
                              onChange={(e) => setRate(i, "from", e.target.value)}
                              required
                            />
                          </label>
                          <label className="space-y-1 text-xs">
                            Last night
                            <input
                              type="date"
                              className="h-9 w-full rounded-md border border-[var(--input)] bg-transparent px-2 text-sm"
                              min={r.from || stay.checkIn}
                              max={last}
                              value={r.to}
                              onChange={(e) => setRate(i, "to", e.target.value)}
                              required
                            />
                          </label>
                          <label className="space-y-1 text-xs">
                            AED a night{nights ? ` · ${nights}n` : ""}
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              className="h-9 w-full rounded-md border border-[var(--input)] bg-transparent px-2 text-sm"
                              value={r.rate}
                              onChange={(e) => setRate(i, "rate", e.target.value)}
                              required
                            />
                          </label>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label="Remove this rate"
                            onClick={() => setRates(rates.filter((_, j) => j !== i))}
                          >
                            <X className="size-4" />
                          </Button>
                        </div>
                      );
                    })}
                    <div className="space-y-1 rounded-lg border border-[var(--border)] p-3 text-xs">
                      {summary.periods.map((p, i) => (
                        <div key={i} className="flex justify-between">
                          <span>
                            {formatDate(p.from)} – {formatDate(p.to)}: {p.nights} nights × {formatAED(p.rate)}
                          </span>
                          <span className="tabular">{formatAED(p.amount)}</span>
                        </div>
                      ))}
                      {summary.otherNights > 0 && (
                        <div className="flex justify-between text-[var(--muted-foreground)]">
                          <span>Other {summary.otherNights} nights, sharing the rest of the total</span>
                          <span className="tabular">{formatAED(summary.otherRate)} a night</span>
                        </div>
                      )}
                      {summary.otherNights > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <span>Or price the other nights at</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            aria-label="AED a night for the other nights"
                            className="h-7 w-24 rounded-md border border-[var(--input)] bg-transparent px-2 text-xs"
                            value={otherRate}
                            onChange={(e) => setOtherRate(e.target.value)}
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            disabled={otherRate === "" || !(Number(otherRate) >= 0)}
                            onClick={() =>
                              setV({
                                ...v,
                                accommodation: String(
                                  Math.round((summary.ratedTotal + summary.otherNights * Number(otherRate)) * 100) / 100
                                ),
                              })
                            }
                          >
                            Set the total
                          </Button>
                        </div>
                      )}
                      {summary.otherNights === 0 && Math.abs(summary.ratedTotal - num(v.accommodation)) >= 0.01 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="link"
                          className="h-auto p-0 text-xs"
                          onClick={() => setV({ ...v, accommodation: String(summary.ratedTotal) })}
                        >
                          Every night has a rate: set the total to {formatAED(summary.ratedTotal)}
                        </Button>
                      )}
                      {summary.ratedTotal > num(v.accommodation) && (
                        <p className="font-medium text-[var(--destructive)]">
                          The rates come to more than the accommodation total.
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
            <div className="rounded-lg bg-[var(--muted)] p-3 text-sm sm:col-span-2">
              <div className="flex justify-between font-semibold">
                <span>Guest pays</span>
                <span className="tabular">{formatAED(gross)}</span>
              </div>
              <div className="mt-1 flex justify-between text-[var(--muted-foreground)]">
                <span>Payout (after commission and Tourism Dirham)</span>
                <span className="tabular">{formatAED(payout)}</span>
              </div>
            </div>
          </div>
          )}

          <DialogFooter>
            <Submit pending={saving} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
