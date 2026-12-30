"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Loader2, Send, Sparkles, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/dates";
import {
  cancelFields,
  incidentFields,
  articleFields,
  blockFields,
  moveFields,
  requestsFields,
  timesFields,
  newBookingFields,
  priceFields,
  refundFields,
  stayFields,
  ticketFields,
  type Proposal,
} from "@/lib/assistant/proposals";
import { INCIDENT_CATEGORY, MAINTENANCE_CATEGORY } from "@/lib/labels";
import { Dictation } from "./dictation";
import { askAssistant, recordAssistantOutcome, type AskResult } from "./actions";
import {
  blockDates,
  changeBookingStatus,
  createBooking,
  moveBooking,
  updateBookingPrice,
  updateBookingStay,
  updateSpecialRequests,
  updateStayTimes,
} from "../bookings/actions";
import { createTicket } from "../maintenance/actions";
import { createRefund } from "../refunds/actions";
import { createIncident } from "../incidents/actions";
import { addArticle } from "../website/news/article-actions";

const EXAMPLES = [
  "Seven Palm 1134, Timo Döpker, 23 to 26, 266 a night, paid direct",
  "Extend Timo's stay to the 28th",
  "AC not cooling in Marina 2304, guest complaining, urgent",
  "I paid 85 for cleaning supplies today",
];

const TITLES: Record<Proposal["kind"], string> = {
  new_booking: "New booking",
  booking_dates: "Change booking dates",
  cancel_booking: "Cancel booking",
  maintenance: "New ticket",
  refund: "New refund claim",
  incident: "Guest incident",
  website_article: "Website news article",
  move_booking: "Move booking to another unit",
  block_dates: "Block dates",
  stay_times: "Check-in and check-out times",
  special_requests: "Special requests",
};

const aed = (n: number) => `AED ${n.toLocaleString("en-AE", { maximumFractionDigits: 2 })}`;
const words = (s: string) => s.replaceAll("_", " ");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

function rows(p: Proposal): [string, React.ReactNode][] {
  switch (p.kind) {
    case "new_booking":
      return [
        ["Unit", p.unitLabel],
        ["Guest", [p.guestName, p.guestPhone, p.guestEmail].filter(Boolean).join(" · ")],
        ["Stay", `${formatDate(p.checkIn)} → ${formatDate(p.checkOut)} · ${p.nights} night${p.nights === 1 ? "" : "s"}`],
        ["Price", `${aed(p.nightlyRate)} a night · ${aed(p.total)} in total`],
        ["Guests", `${p.adults} adult${p.adults === 1 ? "" : "s"}${p.children ? `, ${p.children} children` : ""}`],
        ["Channel", `${words(p.channel)} · ${p.status}`],
        ...(p.notes ? ([["Notes", p.notes]] as [string, string][]) : []),
      ];
    case "booking_dates":
      return [
        ["Booking", p.bookingLabel],
        ["Now", `${formatDate(p.fromCheckIn)} → ${formatDate(p.fromCheckOut)}`],
        ["New", `${formatDate(p.checkIn)} → ${formatDate(p.checkOut)} · ${p.nights} night${p.nights === 1 ? "" : "s"}`],
        ...(p.nightlyRate !== null
          ? ([["Price", `${aed(p.nightlyRate)} a night · ${aed(p.nightlyRate * p.nights)} for the stay`]] as [string, string][])
          : []),
      ];
    case "cancel_booking":
      return [
        ["Booking", p.bookingLabel],
        ["Reason", p.reason ?? "—"],
      ];
    case "maintenance":
      return [
        ["Unit", p.unitLabel],
        ["Ticket", `${p.title}`],
        ["Type", `${p.ticketKind} · ${MAINTENANCE_CATEGORY[p.category as keyof typeof MAINTENANCE_CATEGORY] ?? words(p.category)} · ${p.priority} priority`],
        ["Reported by", p.reportedBy],
        ...(p.description ? ([["Details", p.description]] as [string, string][]) : []),
      ];
    case "refund":
      return [
        ["Paid by", p.spentBy],
        ["For", p.description],
        ["Amount", aed(p.amount)],
        ["Paid on", formatDate(p.spentOn)],
      ];
    case "incident":
      return [
        ["Unit", p.unitLabel],
        ...(p.bookingLabel ? ([["Stay", p.bookingLabel]] as [string, string][]) : []),
        ["What", INCIDENT_CATEGORY[p.category as keyof typeof INCIDENT_CATEGORY] ?? words(p.category)],
        ["When", formatDate(p.occurredOn)],
        ["Details", p.description],
        ...(p.chargeAed !== null ? ([["Charge", aed(p.chargeAed)]] as [string, string][]) : []),
      ];
    case "move_booking":
      return [
        ["Booking", p.bookingLabel],
        ["From", p.fromUnit],
        ["To", p.unitLabel],
      ];
    case "block_dates":
      return [
        ["Unit", p.unitLabel],
        ["Dates", `${formatDate(p.startDate)} → ${formatDate(p.endDate)} (free again)`],
        ["Reason", words(p.reason)],
        ...(p.note ? ([["Note", p.note]] as [string, string][]) : []),
      ];
    case "stay_times":
      return [
        ["Booking", p.bookingLabel],
        ["Check-in", p.checkInTime ?? "15:00 (standard)"],
        ["Check-out", p.checkOutTime ?? "12:00 (standard)"],
      ];
    case "special_requests":
      return [
        ["Booking", p.bookingLabel],
        ["Requests", p.requests ?? "— (removed)"],
      ];
    case "website_article":
      return [
        ["Headline", p.title],
        ["Summary", p.excerpt],
        ["Category", p.category ?? "D|R|P News"],
        ["Article", <span key="body" className="whitespace-pre-line">{p.body}</span>],
      ];
  }
}

type Done = { ok: boolean; text: string; href?: string };

/** Runs the server action the matching form uses; its checks decide. */
async function confirm(p: Proposal): Promise<Done> {
  switch (p.kind) {
    case "new_booking": {
      // Saved: createBooking opens the new booking (a redirect), so this returns only on an error.
      const r = await createBooking({}, form(newBookingFields(p)));
      return { ok: !r.error, text: r.error ?? r.success ?? "Booking saved." };
    }
    case "booking_dates": {
      const r = await updateBookingStay(p.bookingId, {}, form(stayFields(p)));
      if (r.error) return { ok: false, text: r.error, href: `/bookings/${p.bookingId}` };
      const price = priceFields(p);
      if (price) {
        const priced = await updateBookingPrice(p.bookingId, {}, form(price));
        if (priced.error) {
          return { ok: false, text: `Dates saved, but the price was not: ${priced.error}`, href: `/bookings/${p.bookingId}` };
        }
        return { ok: true, text: "Dates and price saved.", href: `/bookings/${p.bookingId}` };
      }
      return { ok: true, text: r.success ?? "Dates saved.", href: `/bookings/${p.bookingId}` };
    }
    case "cancel_booking": {
      const r = await changeBookingStatus({}, form(cancelFields(p)));
      return { ok: !r.error, text: r.error ?? r.success ?? "Booking cancelled.", href: `/bookings/${p.bookingId}` };
    }
    case "maintenance": {
      const r = await createTicket({}, form(ticketFields(p)));
      if (r.error || !r.id) return { ok: false, text: r.error ?? "The ticket was not saved." };
      return { ok: true, text: "Ticket raised. Add photos on the ticket if you have them.", href: `/maintenance/${r.id}` };
    }
    case "refund": {
      const r = await createRefund(form(refundFields(p)));
      if (r.error || !r.id) return { ok: false, text: r.error ?? "The claim was not saved." };
      return { ok: true, text: "Claim saved. Add the receipt to it on the Refunds page.", href: "/refunds" };
    }
    case "incident": {
      const r = await createIncident(form(incidentFields(p)));
      if (r.error || !r.id) return { ok: false, text: r.error ?? "The incident was not saved." };
      return { ok: true, text: "Incident reported. Add photos on the incident.", href: `/incidents/${r.id}` };
    }
    case "move_booking": {
      const r = await moveBooking(p.bookingId, {}, form(moveFields(p)));
      return { ok: !r.error, text: r.error ?? r.success ?? "Stay moved.", href: `/bookings/${p.bookingId}` };
    }
    case "block_dates": {
      const r = await blockDates({}, form(blockFields(p)));
      return { ok: !r.error, text: r.error ?? r.success ?? "Dates blocked.", href: `/units/${p.unitId}` };
    }
    case "stay_times": {
      const r = await updateStayTimes(p.bookingId, {}, form(timesFields(p)));
      return { ok: !r.error, text: r.error ?? r.success ?? "Times saved.", href: `/bookings/${p.bookingId}` };
    }
    case "special_requests": {
      const r = await updateSpecialRequests(p.bookingId, {}, form(requestsFields(p)));
      return { ok: !r.error, text: r.error ?? r.success ?? "Requests saved.", href: `/bookings/${p.bookingId}` };
    }
    case "website_article": {
      const r = await addArticle({}, form(articleFields(p)));
      if (r.error) return { ok: false, text: r.error, href: "/website/news" };
      return { ok: true, text: r.success ?? "Published.", href: "/website/news" };
    }
  }
}

function ProposalCard({ proposal, logId }: { proposal: Proposal; logId?: string }) {
  const [pending, start] = React.useTransition();
  const [done, setDone] = React.useState<Done | null>(null);
  const [dismissed, setDismissed] = React.useState(false);
  if (dismissed) return null;

  const run = () =>
    start(async () => {
      if (logId && proposal.kind === "new_booking") {
        // A saved booking navigates away before confirm() returns.
        void recordAssistantOutcome({ logId, kind: proposal.kind, ok: true, result: "Confirmed" });
      }
      const result = await confirm(proposal);
      setDone(result);
      if (logId && proposal.kind !== "new_booking") {
        void recordAssistantOutcome({ logId, kind: proposal.kind, ok: result.ok, result: result.text });
      } else if (logId && !result.ok) {
        void recordAssistantOutcome({ logId, kind: proposal.kind, ok: false, result: result.text });
      }
    });

  const saved = done?.ok === true;
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-sm)]">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{TITLES[proposal.kind]}</h3>
        {saved ? <Badge variant="success">Saved</Badge> : <Badge variant="brand">Check and confirm</Badge>}
      </div>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm">
        {rows(proposal).map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-[var(--muted-foreground)]">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
      {proposal.warnings.length > 0 && !saved && (
        <ul className="mt-3 space-y-1 rounded-lg bg-[var(--warning)]/12 p-2.5 text-sm">
          {proposal.warnings.map((w) => (
            <li key={w} className="flex gap-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[var(--warning-foreground)]" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}
      {done && (
        <p className={`mt-3 text-sm ${done.ok ? "text-[var(--success)]" : "text-[var(--destructive)]"}`}>
          {done.text}{" "}
          {done.href && (
            <Link href={done.href} className="font-medium underline underline-offset-4">
              Open
            </Link>
          )}
        </p>
      )}
      {!saved && (
        <div className="mt-4 flex gap-2">
          <Button variant="brand" onClick={run} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Check />}
            Confirm
          </Button>
          <Button variant="outline" onClick={() => setDismissed(true)} disabled={pending}>
            <X />
            Not this
          </Button>
        </div>
      )}
    </div>
  );
}

export function AssistantBox({ ready }: { ready: boolean }) {
  const [message, setMessage] = React.useState("");
  const messageRef = React.useRef(message);
  React.useEffect(() => {
    messageRef.current = message;
  }, [message]);
  const [answer, setAnswer] = React.useState<AskResult | null>(null);
  const [round, setRound] = React.useState(0);
  const [pending, start] = React.useTransition();

  const send = () => {
    if (message.trim().length < 2 || pending) return;
    start(async () => {
      const result = await askAssistant(message);
      setAnswer(result);
      setRound((r) => r + 1);
    });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-sm)]">
        <Textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Type or paste a message: a new booking, a date change, a cancellation, a repair, a refund claim, a guest incident, moving a stay, blocking dates, check-in times, guest requests or website news…"
          rows={5}
          maxLength={4000}
          disabled={!ready}
          className="resize-y"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[var(--muted-foreground)]">
            Ask DRP only suggests. Nothing is saved until you press Confirm.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Dictation base={() => messageRef.current} onText={setMessage} disabled={!ready || pending} />
            <Button variant="brand" onClick={send} disabled={!ready || pending || message.trim().length < 2}>
            {pending ? <Loader2 className="animate-spin" /> : <Send />}
            {pending ? "Reading…" : "Send"}
            </Button>
          </div>
        </div>
      </div>

      {!answer && !pending && ready && (
        <div className="space-y-2">
          <p className="text-sm text-[var(--muted-foreground)]">For example:</p>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => setMessage(e)}
                className="rounded-full border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-left text-sm hover:bg-[var(--muted)]"
              >
                {e}
              </button>
            ))}
          </div>
        </div>
      )}

      {answer?.error && (
        <p className="rounded-xl bg-[var(--destructive)]/10 p-3 text-sm text-[var(--destructive)]">{answer.error}</p>
      )}
      {answer?.reply && (
        <div className="flex gap-3 rounded-xl bg-[var(--accent)] p-3 text-sm text-[var(--accent-foreground)]">
          <Sparkles className="mt-0.5 size-4 shrink-0" />
          <p className="whitespace-pre-line">{answer.reply}</p>
        </div>
      )}
      {answer?.proposals.map((p, i) => (
        <ProposalCard key={`${round}-${i}`} proposal={p} logId={answer.logId} />
      ))}
      {answer && answer.proposals.length > 0 && (
        <p className="text-xs text-[var(--muted-foreground)]">
          Something wrong? Correct the message above and send it again.
        </p>
      )}
    </div>
  );
}
