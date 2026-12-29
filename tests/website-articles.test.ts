import { test } from "node:test";
import assert from "node:assert/strict";
import { articleSections, articleSlug } from "@/lib/website-articles";

test("articleSlug", () => {
  assert.equal(articleSlug("Happy New Year 2027 from D|R|P!"), "happy-new-year-2027-from-d-r-p");
  assert.equal(articleSlug("Café à Dubaï"), "cafe-a-dubai");
  assert.equal(articleSlug("!!!"), "article");
});

test("articleSections: paragraphs and ## headings", () => {
  const body = "We thank you.\nFor everything.\n\n## The year ahead\nMore homes.\n\nAnd more care.";
  assert.deepEqual(articleSections(body), [
    { paragraphs: ["We thank you. For everything."] },
    { heading: "The year ahead", paragraphs: ["More homes.", "And more care."] },
  ]);
});
