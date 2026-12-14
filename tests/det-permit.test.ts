import { test } from "node:test";
import assert from "node:assert/strict";
import { datesIn, parsePermitText } from "@/lib/det-permit";

test("dates in the forms DET and the UAE use, day first", () => {
  assert.deepEqual(datesIn("26/12/2025 and 26-12-2026"), ["2025-12-26", "2026-12-26"]);
  assert.deepEqual(datesIn("26 Dec 2026, 1-Jan-2027, December 3, 2027, 2028-02-29"), [
    "2026-12-26",
    "2027-01-01",
    "2027-12-03",
    "2028-02-29",
  ]);
  assert.deepEqual(datesIn("31/02/2026"), []);
});

test("a permit laid out as label: value lines", () => {
  const text = `Department of Economy and Tourism
Holiday Home Unit Permit تصريح بيت العطلات
Permit No: MAR-ZUM-KYUPC
Unit Classification: Standard
Issue Date: 27/12/2026
Expiry Date: 26/12/2027
Holiday Home Operator: D|R|P Holiday Homes L.L.C مشغل بيت العطلات
Trade License No. 1234567
NOC Reference: NOC-ZT-2291`;
  assert.deepEqual(parsePermitText(text), {
    permitNumber: "MAR-ZUM-KYUPC",
    classification: "Standard",
    issuedOn: "2026-12-27",
    expiresOn: "2027-12-26",
    operatorName: "D|R|P Holiday Homes L.L.C",
    operatorLicenceNumber: "1234567",
    nocReference: "NOC-ZT-2291",
  });
});

test("labels and values in separate runs, as pdf.js often returns them", () => {
  const text = "Permit Number\n\nMAR-ZUM-KYUPC\nValid From\n 26 Dec 2025 \nValid Until\n26 Dec 2026\nCategory Deluxe";
  const fields = parsePermitText(text);
  assert.equal(fields.permitNumber, "MAR-ZUM-KYUPC");
  assert.equal(fields.issuedOn, "2025-12-26");
  assert.equal(fields.expiresOn, "2026-12-26");
  assert.equal(fields.classification, "Deluxe");
});

test("without labels: the permit's shape and the first and last dates", () => {
  const fields = parsePermitText("BUS-BAY-AB12C  01/03/2026  ...  printed 05/03/2026 ... 28/02/2027");
  assert.equal(fields.permitNumber, "BUS-BAY-AB12C");
  assert.equal(fields.issuedOn, "2026-03-01");
  assert.equal(fields.expiresOn, "2027-02-28");
});

test("nothing recognisable gives nothing, not guesses", () => {
  assert.deepEqual(parsePermitText("Hello world"), {});
});
