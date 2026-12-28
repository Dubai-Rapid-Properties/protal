import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDay, staysOn, type DashboardBooking } from "@/lib/dashboard-day";

const stay = (id: string, checkIn: string, checkOut: string, unit = id): DashboardBooking => ({
  id,
  number: `DRP-${id}`,
  guest: null,
  unit,
  checkIn,
  checkOut,
  payout: null,
  status: "confirmed",
});

test("the day from the address bar, or today", () => {
  assert.equal(parseDay(undefined, "2026-12-28"), "2026-12-28");
  assert.equal(parseDay("2026-12-30", "2026-12-28"), "2026-12-30");
  assert.equal(parseDay("2026-02-30", "2026-12-28"), "2026-12-28");
  assert.equal(parseDay("tomorrow", "2026-12-28"), "2026-12-28");
  assert.equal(parseDay("2026-1-5", "2026-12-28"), "2026-12-28");
});

test("arriving, leaving and staying on a day", () => {
  const stays = [
    stay("in", "2026-12-28", "2027-01-02"),
    stay("out", "2026-12-20", "2026-12-28"),
    stay("over", "2026-12-26", "2026-12-30"),
    stay("later", "2026-12-29", "2027-01-01"),
  ];
  const day = staysOn(stays, "2026-12-28");
  assert.deepEqual(day.arriving.map((s) => s.id), ["in"]);
  assert.deepEqual(day.leaving.map((s) => s.id), ["out"]);
  assert.deepEqual(day.staying.map((s) => s.id), ["over"]);
});

test("a same-day turnover shows the unit leaving and arriving", () => {
  const day = staysOn([stay("a", "2026-12-25", "2026-12-28", "1134"), stay("b", "2026-12-28", "2026-12-31", "1134")], "2026-12-28");
  assert.equal(day.leaving.length, 1);
  assert.equal(day.arriving.length, 1);
  assert.equal(day.staying.length, 0);
});

test("each list is ordered by unit", () => {
  const day = staysOn([stay("b", "2026-12-28", "2026-12-30", "Marina 2"), stay("a", "2026-12-28", "2026-12-30", "Bay 4")], "2026-12-28");
  assert.deepEqual(day.arriving.map((s) => s.unit), ["Bay 4", "Marina 2"]);
});
