import { test } from "node:test";
import assert from "node:assert/strict";
import { splitEarningsAmounts, type AirbnbEarnings } from "@/lib/airbnb/earnings-csv";

// Rielle, Cloud Tower 2704 on Airbnb, 24 Dec - 7 Jan, put up in three units: 5, 2 and 7 nights.
const RESERVATION: AirbnbEarnings = {
  code: "HMRZQQWB8D",
  guest: "Rielle Trinos",
  currency: "AED",
  amount: 5452.17,
  serviceFee: 177.33,
  cleaningFee: 0,
  grossEarnings: 5629.5,
  occupancyTaxes: 0,
  rows: 1,
  listing: null,
} as AirbnbEarnings;

test("an Airbnb reservation's earnings shared over the parts of a split stay", () => {
  const parts = splitEarningsAmounts(RESERVATION, [5, 2, 7]);
  assert.equal(parts.length, 3);
  assert.deepEqual(
    parts.map((p) => p.payout_expected_aed),
    [1947.2, 778.88, 2726.09]
  );
  const sum = (k: keyof (typeof parts)[number]) =>
    Math.round(parts.reduce((s, p) => s + Number(p[k] ?? 0), 0) * 100) / 100;
  assert.equal(sum("payout_expected_aed"), 5452.17);
  assert.equal(sum("accommodation_aed"), 5629.5);
  assert.equal(sum("channel_commission_aed"), 177.33);
  assert.equal(sum("gross_total_aed"), 5629.5);
});
