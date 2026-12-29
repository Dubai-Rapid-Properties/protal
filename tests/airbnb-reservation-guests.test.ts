import { test } from "node:test";
import assert from "node:assert/strict";
import { describeGuests, guestsOnReservationPage } from "@/lib/airbnb/reservation-guests";
import { extensionFiles } from "@/lib/airbnb/extension";

const page = [
  "Ahmad Arsalai",
  "Stunning Marina & Ain Dubai Views",
  "Check-in",
  "Wed, 30 Dec",
  "Checkout",
  "Sat, 2 Jan",
  "Guests",
  "2 adults, 1 child",
  "Confirmation code",
  "HMQNTA8PN4",
].join("\n");

test("a reservation page: the code from its address, the adults, children and infants", () => {
  assert.deepEqual(guestsOnReservationPage(page, "https://www.airbnb.co.uk/hosting/reservations/details/HMQNTA8PN4"), {
    code: "HMQNTA8PN4",
    adults: 2,
    children: 1,
    infants: 0,
  });
});

test("a total of guests alone is not taken (it may be the listing's limit)", () => {
  const text = "Confirmation code HMQNTA8PN4\nThis place fits 4 guests";
  assert.equal(guestsOnReservationPage(text, null), null);
});

test("the address's code wins over another code on the page", () => {
  const text = page.replace("HMQNTA8PN4", "HMAAAAAAAA");
  assert.equal(guestsOnReservationPage(text, "https://www.airbnb.com/hosting/reservations/details/HMQNTA8PN4")?.code, "HMQNTA8PN4");
});

test("describeGuests", () => {
  assert.equal(describeGuests({ adults: 2, children: 1, infants: 0 }), "2 adults, 1 child");
  assert.equal(describeGuests({ adults: 1, children: 0, infants: 2 }), "1 adult, 2 infants");
});

test("the extension's scripts are valid JavaScript", () => {
  for (const [name, body] of Object.entries(extensionFiles("https://admin.example.com", null))) {
    if (name.endsWith(".js")) assert.doesNotThrow(() => new Function(String(body)), name);
  }
});
