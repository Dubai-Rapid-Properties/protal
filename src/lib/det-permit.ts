/**
 * Reads a DET holiday home permit's details from the text of its PDF, so
 * recording a permit (or its renewal) is: upload the PDF, check, save.
 *
 * DET's PDF is a generated document with "label: value" pairs in English
 * (often beside the Arabic). The layout is not published and has changed
 * over the years, so this looks for each label's value near it and falls
 * back on the shape of the value. Everything found is only a suggestion:
 * staff see it in the form and correct it before saving.
 */

export type PermitFields = {
  permitNumber?: string;
  classification?: string;
  issuedOn?: string; // yyyy-mm-dd
  expiresOn?: string; // yyyy-mm-dd
  operatorName?: string;
  operatorLicenceNumber?: string;
  nocReference?: string;
};

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const DATE =
  /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b|\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b|\b(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s-,]+(\d{4})\b|\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b/g;

function iso(y: number, m: number, d: number): string | undefined {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return undefined; // 31 Feb
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export type DateOrder = "dmy" | "mdy";

/**
 * Which way round the document writes numeric dates. DET's permit PDF writes
 * them month first (12/26/2026); most UAE documents day first. A part above
 * 12 settles it; with nothing to go on, day first.
 */
export function dateOrderOf(text: string): DateOrder {
  let mdy = false;
  let dmy = false;
  for (const m of text.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/g)) {
    if (+m[2] > 12) mdy = true;
    if (+m[1] > 12) dmy = true;
  }
  return mdy && !dmy ? "mdy" : "dmy";
}

/** Every date in the text, in order, as yyyy-mm-dd. Numeric dates are read day first unless told otherwise. */
export function datesIn(text: string, order: DateOrder = "dmy"): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(DATE)) {
    let value: string | undefined;
    if (m[1]) value = iso(+m[1], +m[2], +m[3]);
    else if (m[4]) value = order === "mdy" ? iso(+m[6], +m[4], +m[5]) : iso(+m[6], +m[5], +m[4]);
    else if (m[7]) {
      const month = MONTHS[m[8].slice(0, 4).toLowerCase()] ?? MONTHS[m[8].slice(0, 3).toLowerCase()];
      if (month) value = iso(+m[9], month, +m[7]);
    } else if (m[10]) {
      const month = MONTHS[m[10].slice(0, 4).toLowerCase()] ?? MONTHS[m[10].slice(0, 3).toLowerCase()];
      if (month) value = iso(+m[12], month, +m[11]);
    }
    if (value) out.push(value);
  }
  return out;
}

/** The text just after the first match of `label`, up to `reach` characters. */
function after(text: string, label: RegExp, reach = 80): string | undefined {
  const m = label.exec(text);
  if (!m) return undefined;
  return text.slice(m.index + m[0].length, m.index + m[0].length + reach);
}

/** The non-blank line after the one holding `index`. */
function nextLine(text: string, index: number): string {
  const rest = text.slice(text.indexOf("\n", index) + 1 || text.length).split("\n");
  return rest.find((l) => l.trim()) ?? "";
}

/**
 * The date that belongs to a label. Either on the label's own line
 * ("Issue Date: 27/12/2026"), or - as in DET's permit, where labels sit side
 * by side with their values on the line below - in the same column of the
 * next line ("Lease Start Date  Lease Expiry Date" / "12/26/2026 12/26/2027").
 */
function dateFor(text: string, label: RegExp, order: DateOrder): string | undefined {
  const m = label.exec(text);
  if (!m) return undefined;
  const lineStart = text.lastIndexOf("\n", m.index) + 1;
  const lineEnd = text.indexOf("\n", m.index) === -1 ? text.length : text.indexOf("\n", m.index);
  const own = datesIn(text.slice(m.index + m[0].length, lineEnd), order);
  if (own.length) return own[0];
  const column = (text.slice(lineStart, m.index).match(/\bdate\b/gi) ?? []).length;
  const below = datesIn(nextLine(text, m.index), order);
  return below[column] ?? below[0];
}

/** A reference token: letters and digits, with - / . inside. */
function tokenAfter(text: string, label: RegExp, reach = 60): string | undefined {
  const near = after(text, label, reach);
  if (!near) return undefined;
  const m = /^[\s:.#\-–]*([A-Z0-9][A-Z0-9\-/.]{2,39})/i.exec(near);
  const token = m?.[1]?.replace(/[.\-/]+$/, "");
  // A token that is only letters is a word (the next label), not a number.
  if (!token || !/\d/.test(token) && !/-/.test(token)) return undefined;
  return token.toUpperCase();
}

/** The rest of the line after `label`, trimmed of separators. */
function lineAfter(text: string, label: RegExp): string | undefined {
  const m = label.exec(text);
  if (!m) return undefined;
  const rest = text.slice(m.index + m[0].length).split("\n");
  // The value is on the label's line, or (DET's layout) alone on the next.
  let line = rest[0].replace(/^[\s:.\-–]+/, "").trim();
  if (!line) line = (rest.slice(1).find((l) => l.trim()) ?? "").trim();
  return line.length >= 3 && /[A-Za-z]/.test(line) ? line.slice(0, 120) : undefined;
}

/** DET permit numbers on listings: area, building, code, e.g. MAR-ZUM-KYUPC. */
const PERMIT_SHAPE = /\b([A-Z]{2,5}-[A-Z0-9]{2,5}-[A-Z0-9]{3,8})\b/;

const CLASSES = ["Standard", "Deluxe", "Premium", "Golden", "Silver", "Bronze", "Platinum"];

export function parsePermitText(raw: string): PermitFields {
  // pdf.js gives runs of spaces and odd line breaks; keep lines, tidy the rest.
  // The Arabic beside each English label (and the odd glyphs a PDF font turns
  // it into) is dropped: the English labels and values are what is read.
  const text = raw
    .replace(/\r/g, "")
    .replace(/[^\x00-\x7FÀ-ɏ\n]+/g, " ")
    .replace(/[ \t]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .join("\n");
  const order = dateOrderOf(text);
  const fields: PermitFields = {};

  fields.permitNumber =
    tokenAfter(text, /permit\s*(?:no|number|num|#)\b\.?/i) ??
    tokenAfter(text, /(?:licen[cs]e|registration)\s*(?:no|number)\.?\s*(?=[:\s]*[A-Z]{2,5}-)/i) ??
    PERMIT_SHAPE.exec(text)?.[1];

  // DET's permit calls its validity the "lease" of the unit. Checked first, so
  // the operator licence's expiry on the same permit is not taken for it.
  fields.issuedOn =
    dateFor(text, /(?:lease|permit)\s*start\s*date/i, order) ??
    dateFor(
      text,
      /(?:issue(?:d)?\s*(?:date|on)|date\s*of\s*issue|start\s*date|valid\s*from|effective\s*(?:date|from)|from\s*date)/i,
      order
    );
  fields.expiresOn =
    dateFor(text, /(?:lease|permit)\s*(?:expiry|end)\s*date/i, order) ??
    dateFor(
      text,
      /(?<!licen[cs]e\s{0,3})(?:expir(?:y|es|ation)\s*(?:date|on)?|date\s*of\s*expiry|end\s*date|valid\s*(?:until|till|to|up\s*to)|to\s*date)/i,
      order
    );
  // Labels not found: the earliest and latest dates are the validity.
  if (!fields.issuedOn || !fields.expiresOn) {
    const all = [...new Set(datesIn(text, order))].sort();
    if (all.length >= 2) {
      fields.issuedOn ??= all[0];
      fields.expiresOn ??= all[all.length - 1];
    }
  }
  if (fields.issuedOn && fields.expiresOn && fields.expiresOn <= fields.issuedOn) {
    fields.expiresOn = undefined;
  }

  const classNear = after(text, /(?:classification|category|class|grade)\b/i, 60) ?? text;
  const cls = CLASSES.find((c) => new RegExp(`\\b${c}\\b`, "i").test(classNear)) ??
    CLASSES.find((c) => new RegExp(`\\b${c}\\b`, "i").test(text));
  if (cls) fields.classification = cls;

  fields.operatorName = lineAfter(
    text,
    /(?:holiday\s*homes?\s*operator|operator\s*name|operator|company\s*name|establishment\s*name)\b(?!\s*(?:licen|no\b|number))/i
  );
  fields.operatorLicenceNumber = tokenAfter(
    text,
    /(?:trade\s*licen[cs]e|operator\s*licen[cs]e|establishment\s*licen[cs]e|licen[cs]e)\s*(?:no|number|#)\.?/i
  );
  if (fields.operatorLicenceNumber === fields.permitNumber) fields.operatorLicenceNumber = undefined;

  fields.nocReference = tokenAfter(text, /\bNOC\s*(?:ref(?:erence)?|no|number|#)?\.?/i);

  for (const key of Object.keys(fields) as (keyof PermitFields)[]) {
    if (!fields[key]) delete fields[key];
  }
  return fields;
}
