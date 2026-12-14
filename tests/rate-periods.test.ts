import { test } from "node:test";
import assert from "node:assert/strict";
import { lastNight, nightsIn, ratePeriodsError, readRatePeriods, summariseRates } from "@/lib/rate-periods";

// Jessie, Cloud Tower 2704: 4 May - 23 Dec 2026, 233 nights.
const IN = "2026-05-04";
const OUT = "2026-12-23";
const RATES = [
  { from: "2026-11-16", to: "2026-12-03", rate: 216.67 },
  { from: "2026-12-04", to: "2026-12-15", rate: 322.58 },
];

test("nights count the first and last night", () => {
  assert.equal(nightsIn(RATES[0]), 18);
  assert.equal(nightsIn(RATES[1]), 12);
  assert.equal(lastNight(OUT), "2026-12-22");
});

test("a long stay priced by dates", () => {
  const s = summariseRates(RATES, 233, 31832);
  assert.deepEqual(s.periods.map((p) => p.amount), [3900.06, 3870.96]);
  assert.equal(s.ratedTotal, 7771.02);
  assert.equal(s.otherNights, 203);
  assert.equal(s.otherRate, 118.53);
});

test("rates must sit inside the stay and not overlap", () => {
  assert.equal(ratePeriodsError(RATES, IN, OUT), null);
  assert.match(ratePeriodsError([{ from: "2026-12-20", to: "2026-12-23", rate: 100 }], IN, OUT) ?? "", /within the stay/);
  assert.match(
    ratePeriodsError([RATES[0], { from: "2026-12-03", to: "2026-12-05", rate: 1 }], IN, OUT) ?? "",
    /overlap/
  );
  assert.match(ratePeriodsError([{ from: "2026-12-05", to: "2026-12-04", rate: 1 }], IN, OUT) ?? "", /ends before/);
});

test("stored periods are read defensively", () => {
  assert.deepEqual(readRatePeriods(null), []);
  assert.deepEqual(readRatePeriods([{ from: "2026-11-16", to: "2026-12-03", rate: "216.67" }, { from: "x" }]), [
    { from: "2026-11-16", to: "2026-12-03", rate: 216.67 },
  ]);
});
