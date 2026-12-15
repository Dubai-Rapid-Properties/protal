import { test } from "node:test";
import assert from "node:assert/strict";
import { ownerStayCheckOut, ownerStayLabel, statementOwnerStays } from "@/lib/statements/summary";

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
