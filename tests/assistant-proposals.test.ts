import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blockFields,
  cancelFields,
  moveFields,
  requestsFields,
  timesFields,
  newBookingFields,
  priceFields,
  stayFields,
  toProposal,
  type BookingRef,
  type ProposalContext,
} from "@/lib/assistant/proposals";

const UNIT = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";

function ctx(): ProposalContext {
  const booking: BookingRef = {
    id: BOOKING,
    number: "DRP-BKG-2026-8840",
    unitId: UNIT,
    unitLabel: "Seven Palm · 1134",
    guest: "Timo Döpker",
    checkIn: "2026-12-20",
    checkOut: "2026-12-23",
    status: "confirmed",
    adults: 2,
    children: 0,
    infants: 0,
    synced: false,
    fees: { cleaning: 150, extra: 0, tourism: 60, commission: 0 },
  };
  return {
    units: new Map([["U1", { id: UNIT, label: "Seven Palm · 1134", shortStay: true }]]),
    bookings: new Map([["B1", booking]]),
    today: "2026-12-19",
  };
}

const newBooking = {
  unit: "U1",
  guest_name: "Timo Döpker",
  guest_phone: null,
  guest_email: null,
  check_in: "2026-12-23",
  check_out: "2026-12-26",
  nightly_rate: 266,
  total: null,
  channel: "direct",
  status: "confirmed",
  adults: 2,
  children: null,
  notes: null,
};

test("a new booking from a nightly rate: nights and total worked out", () => {
  const made = toProposal("propose_new_booking", newBooking, ctx());
  assert.ok("proposal" in made);
  const p = made.proposal;
  assert.equal(p.kind, "new_booking");
  if (p.kind !== "new_booking") return;
  assert.equal(p.nights, 3);
  assert.equal(p.total, 798);
  assert.deepEqual(p.warnings, []);
  const fields = newBookingFields(p);
  assert.equal(fields.unitId, UNIT);
  assert.equal(fields.nightlyRate, "266");
  assert.equal(fields.children, "0");
});

test("a total only gives the nightly rate; a total that does not add up is flagged", () => {
  const fromTotal = toProposal("propose_new_booking", { ...newBooking, nightly_rate: null, total: 900 }, ctx());
  assert.ok("proposal" in fromTotal && fromTotal.proposal.kind === "new_booking");
  if (!("proposal" in fromTotal) || fromTotal.proposal.kind !== "new_booking") return;
  assert.equal(fromTotal.proposal.nightlyRate, 300);
  assert.match(fromTotal.proposal.warnings.join(" "), /worked out from the total/);

  const both = toProposal("propose_new_booking", { ...newBooking, total: 700 }, ctx());
  assert.ok("proposal" in both);
  if ("proposal" in both) assert.match(both.proposal.warnings.join(" "), /AED 700 in total/);
});

test("made-up references, impossible dates and a missing price are refused", () => {
  assert.ok("error" in toProposal("propose_new_booking", { ...newBooking, unit: "U9" }, ctx()));
  assert.ok("error" in toProposal("propose_new_booking", { ...newBooking, check_out: "2026-12-23" }, ctx()));
  assert.ok("error" in toProposal("propose_new_booking", { ...newBooking, check_in: "2026-02-30" }, ctx()));
  assert.ok("error" in toProposal("propose_new_booking", { ...newBooking, nightly_rate: null }, ctx()));
  assert.ok("error" in toProposal("propose_cancel_booking", { booking: "B7", reason: null }, ctx()));
  assert.ok("error" in toProposal("propose_new_booking", { ...newBooking, channel: "whatsapp" }, ctx()));
});

test("extending a stay keeps the guests and, with a new rate, the fees", () => {
  const made = toProposal(
    "propose_booking_dates",
    { booking: "b1", check_in: "2026-12-20", check_out: "2026-12-26", nightly_rate: 250 },
    ctx()
  );
  assert.ok("proposal" in made);
  if (!("proposal" in made) || made.proposal.kind !== "booking_dates") return;
  assert.equal(made.proposal.nights, 6);
  assert.deepEqual(stayFields(made.proposal), {
    checkIn: "2026-12-20",
    checkOut: "2026-12-26",
    adults: "2",
    children: "0",
    infants: "0",
  });
  assert.deepEqual(priceFields(made.proposal), {
    accommodation: "1500",
    cleaningFee: "150",
    extraFees: "0",
    tourismDirham: "60",
    channelCommission: "0",
  });

  const datesOnly = toProposal(
    "propose_booking_dates",
    { booking: "B1", check_in: "2026-12-20", check_out: "2026-12-26", nightly_rate: null },
    ctx()
  );
  assert.ok("proposal" in datesOnly);
  if ("proposal" in datesOnly && datesOnly.proposal.kind === "booking_dates") {
    assert.equal(priceFields(datesOnly.proposal), null);
    assert.match(datesOnly.proposal.warnings.join(" "), /from 3 to 6 nights/);
  }
});

test("a synced Airbnb stay is not moved; a cancellation sends the cancel transition", () => {
  const c = ctx();
  c.bookings.set("B2", { ...c.bookings.get("B1")!, synced: true });
  assert.ok(
    "error" in
      toProposal("propose_booking_dates", { booking: "B2", check_in: "2026-12-20", check_out: "2026-12-24", nightly_rate: null }, c)
  );
  const cancel = toProposal("propose_cancel_booking", { booking: "B1", reason: "Guest changed plans" }, c);
  assert.ok("proposal" in cancel);
  if ("proposal" in cancel && cancel.proposal.kind === "cancel_booking") {
    assert.deepEqual(cancelFields(cancel.proposal), {
      bookingId: BOOKING,
      transition: "cancel",
      reason: "Guest changed plans",
    });
  }
});

test("tickets need a category of their kind; refunds cannot be dated ahead", () => {
  const ticket = {
    unit: "U1",
    kind: "repair",
    category: "noise",
    priority: "high",
    title: "AC not cooling",
    description: null,
    reported_by: "guest",
  };
  assert.ok("error" in toProposal("propose_maintenance_ticket", ticket, ctx()));
  assert.ok("proposal" in toProposal("propose_maintenance_ticket", { ...ticket, category: "air_conditioning" }, ctx()));

  const refund = { spent_by: "Jasko", description: "Cleaning supplies", amount: 85, spent_on: "2026-12-20" };
  assert.ok("error" in toProposal("propose_refund_claim", refund, ctx()));
  assert.ok("proposal" in toProposal("propose_refund_claim", { ...refund, spent_on: "2026-12-19" }, ctx()));
  assert.ok("error" in toProposal("propose_refund_claim", { ...refund, spent_by: "Someone" }, ctx()));
});

const OTHER = "33333333-3333-4333-8333-333333333333";
function ctx2(): ProposalContext {
  const c = ctx();
  c.units.set("U2", { id: OTHER, label: "Binghatti Apex · 1907", shortStay: true });
  return c;
}

test("move a stay to another unit", () => {
  const made = toProposal("propose_move_booking", { booking: "B1", unit: "U2" }, ctx2());
  assert.ok("proposal" in made);
  assert.equal(made.proposal.kind, "move_booking");
  if (made.proposal.kind !== "move_booking") return;
  assert.equal(made.proposal.unitId, OTHER);
  assert.equal(made.proposal.fromUnit, "Seven Palm · 1134");
  assert.deepEqual(moveFields(made.proposal), { unitId: OTHER });
  assert.ok("error" in toProposal("propose_move_booking", { booking: "B1", unit: "U1" }, ctx2()));
  assert.ok("error" in toProposal("propose_move_booking", { booking: "B9", unit: "U2" }, ctx2()));
});

test("block dates: the end must be after the start", () => {
  const ok = toProposal("propose_block_dates", { unit: "U1", reason: "owner_stay", start_date: "2027-01-05", end_date: "2027-01-10", note: null }, ctx());
  assert.ok("proposal" in ok && ok.proposal.kind === "block_dates");
  if ("proposal" in ok && ok.proposal.kind === "block_dates") {
    assert.deepEqual(blockFields(ok.proposal), { unitId: UNIT, reason: "owner_stay", startDate: "2027-01-05", endDate: "2027-01-10", note: "" });
  }
  assert.ok("error" in toProposal("propose_block_dates", { unit: "U1", reason: "blocked", start_date: "2027-01-10", end_date: "2027-01-05", note: null }, ctx()));
});

test("stay times and special requests", () => {
  const t = toProposal("propose_stay_times", { booking: "B1", check_in_time: "11:00", check_out_time: null }, ctx());
  assert.ok("proposal" in t && t.proposal.kind === "stay_times");
  if ("proposal" in t && t.proposal.kind === "stay_times") assert.deepEqual(timesFields(t.proposal), { checkInTime: "11:00", checkOutTime: "" });
  assert.ok("error" in toProposal("propose_stay_times", { booking: "B1", check_in_time: "25:00", check_out_time: null }, ctx()));
  const r = toProposal("propose_special_requests", { booking: "B1", requests: "A crib" }, ctx());
  assert.ok("proposal" in r && r.proposal.kind === "special_requests");
  if ("proposal" in r && r.proposal.kind === "special_requests") assert.deepEqual(requestsFields(r.proposal), { specialRequests: "A crib" });
});
