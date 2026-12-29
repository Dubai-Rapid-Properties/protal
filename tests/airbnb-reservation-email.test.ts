import { test } from "node:test";
import assert from "node:assert/strict";
import { plausible, readReservationEmail } from "@/lib/airbnb/reservation-email";

test("a confirmation email: code and the adults, children and infants", () => {
  const html = `<html><head><style>.x{color:red}</style></head><body>
    <h1>New booking confirmed! Anna arrives 23 Jan.</h1>
    <table><tr><td>Check-in</td><td>Fri, 23 Jan</td></tr>
    <tr><td>Guests</td><td>2 adults, 1 child, 1 infant</td></tr>
    <tr><td>Confirmation code</td><td>HM2FWQAXSX</td></tr></table></body></html>`;
  assert.deepEqual(readReservationEmail({ subject: "Reservation confirmed - Anna arrives 23 Jan", html }), {
    code: "HM2FWQAXSX",
    adults: 2,
    children: 1,
    infants: 1,
  });
});

test("plain text, an altered reservation, words for numbers", () => {
  const text = "Your reservation HMABC12345 was changed.\nGuests\nThree adults\nCheck-in 23 Jan";
  assert.deepEqual(readReservationEmail({ subject: "Reservation altered", text }), {
    code: "HMABC12345",
    adults: 3,
    children: 0,
    infants: 0,
  });
});

test("only a guest total: counted as adults", () => {
  const got = readReservationEmail({ text: "Confirmation code: HMZZ99YY88 · 4 guests · 3 nights" });
  assert.deepEqual(got, { code: "HMZZ99YY88", adults: 4, children: 0, infants: 0 });
});

test("no code or no count: nothing read", () => {
  assert.equal(readReservationEmail({ text: "2 adults are coming" }), null);
  assert.equal(readReservationEmail({ text: "Payout sent for HM2FWQAXSX" }), null);
  assert.equal(readReservationEmail({ html: "<p>Confirm forwarding to airbnb@example.com</p>" }), null);
});

test("implausible counts are refused", () => {
  assert.equal(plausible({ code: "HM2FWQAXSX", adults: 2, children: 1, infants: 0 }), true);
  assert.equal(plausible({ code: "HM2FWQAXSX", adults: 0, children: 2, infants: 0 }), false);
  assert.equal(plausible({ code: "HM2FWQAXSX", adults: 45, children: 0, infants: 0 }), false);
});
