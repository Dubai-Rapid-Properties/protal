import { test } from "node:test";
import assert from "node:assert/strict";
import { breakdownRows, ownerStayCheckOut, ownerStayLabel, ownerStayNights, statementOwnerStays } from "@/lib/statements/summary";

test("who stayed reads from the note: name, then who they are in brackets", () => {
  assert.equal(ownerStayLabel("Mato. Owner's friend"), "Mato (Owner's friend)");
  assert.equal(ownerStayLabel("Mato - Owner's friend."), "Mato (Owner's friend)");
  assert.equal(ownerStayLabel("Owner"), "Owner");
  assert.equal(ownerStayLabel("  "), "Owner stay");
  assert.equal(ownerStayLabel(null), "Owner stay");
});

test("an owner stay's check-out is at most the period's last day", () => {
  const stay = { unit_id: "u", unit_label: null, note: null, start_date: "2026-12-10", end_date: "2026-12-16", nights: 6 };
  assert.equal(ownerStayCheckOut(stay, "2026-12-15"), "2026-12-15");
  assert.equal(ownerStayCheckOut({ ...stay, end_date: "2026-12-14" }, "2026-12-15"), "2026-12-14");
});

test("a statement from before 0085 has no owner stays", () => {
  assert.deepEqual(statementOwnerStays({}), []);
  assert.deepEqual(statementOwnerStays({ owner_stays: null }), []);
});

test("owner stays go in the booking breakdown with the bookings, by check-in", () => {
  const booking = (id: string, check_in: string, check_out: string) => ({ id, check_in, check_out, entry_date: check_out });
  const mato = { unit_id: "u", unit_label: null, note: "Mato. Owner's friend", start_date: "2026-11-21", end_date: "2026-11-30", nights: 9 };
  const rows = breakdownRows(
    [booking("a", "2026-11-14", "2026-11-21"), booking("b", "2026-12-03", "2026-12-06")],
    [mato],
    "2026-11-16",
    "2026-12-15"
  );
  assert.deepEqual(
    rows.map((r) => (r.kind === "booking" ? r.line.id : "mato")),
    ["a", "mato", "b"]
  );
  assert.equal(rows[0].checkIn, "2026-11-16"); // cut to the period
  assert.equal(ownerStayNights([mato]), 9);
});
