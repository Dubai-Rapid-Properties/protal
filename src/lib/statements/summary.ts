/**
 * The owner statement's figures, as the printed statement and the email to
 * the owner show them (0057). The database computed every total; this only
 * groups the lines and reconciles them with those totals.
 */

export interface SummaryStatement {
  gross_income_aed: number;
  management_fee_aed: number;
  vat_total_aed: number;
  net_payout_aed: number;
}

export interface SummaryLine {
  direction: "income" | "expense";
  category_code: string | null;
  total_aed: number;
  amount_aed: number;
  mgmt_fee_aed: number | null;
  mgmt_fee_vat_aed: number | null;
}

// How the summary splits the expenses: utility fees as entered (0055) and the
// utility bills; maintenance and housekeeping. Anything else shows on its own.
const UTILITIES = new Set(["EXP-OTHER-FEES", "EXP-DEWA", "EXP-CHILLER"]);
const MAINTENANCE = new Set(["EXP-MAINT", "EXP-HOUSEKEEP"]);

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A booking line's management fee with its VAT; null on statements from before 0057. */
export const bookingFee = (l: Pick<SummaryLine, "mgmt_fee_aed" | "mgmt_fee_vat_aed">) =>
  l.mgmt_fee_aed == null ? null : Number(l.mgmt_fee_aed) + Number(l.mgmt_fee_vat_aed ?? 0);

/**
 * A booking's dates as the statement shows them: only the part inside the
 * statement period. A stay that began before the period starts on its first
 * day; one that runs on past it ends on its last day (YYYY-MM-DD strings).
 */
export function stayInPeriod(
  l: { check_in: string | null; check_out: string | null; entry_date: string },
  periodStart: string,
  periodEnd: string
): { checkIn: string | null; checkOut: string } {
  const checkIn = l.check_in && l.check_in < periodStart ? periodStart : l.check_in;
  const checkOut = l.check_out ? (l.check_out > periodEnd ? periodEnd : l.check_out) : l.entry_date;
  return { checkIn, checkOut };
}

export function statementSummary<L extends SummaryLine>(statement: SummaryStatement, lines: L[]) {
  const income = lines.filter((l) => l.direction === "income");
  // Fee lines (fixed-fee agreements; before 0057 the whole fee) go with the
  // bookings, not the expenses.
  const feeLines = lines.filter((l) => l.category_code === "EXP-MGMT-FEE");
  const expenses = lines.filter((l) => l.direction === "expense" && l.category_code !== "EXP-MGMT-FEE");

  const sum = (rows: L[]) => round2(rows.reduce((total, l) => total + Number(l.total_aed), 0));
  const utilities = sum(expenses.filter((l) => UTILITIES.has(l.category_code ?? "")));
  const maintenance = sum(expenses.filter((l) => MAINTENANCE.has(l.category_code ?? "")));
  const totalExpenses = sum(expenses);

  const grossIncome = Number(statement.gross_income_aed);
  const totalFee = round2(Number(statement.management_fee_aed) + Number(statement.vat_total_aed));
  // Statements generated under 0056 took other charges off the payout; show
  // that so the summary still adds up. From 0057 they never reach the owner.
  const deducted = round2(grossIncome - totalExpenses - totalFee - Number(statement.net_payout_aed));

  return {
    income,
    feeLines,
    expenses,
    utilities,
    maintenance,
    otherExpenses: round2(totalExpenses - utilities - maintenance),
    totalExpenses,
    grossIncome,
    totalFee,
    deducted: deducted >= 0.01 ? deducted : 0,
  };
}

/** The properties a statement is for ("Zumurud Tower - 309"), from its lines' units, in order of appearance. */
export function statementProperties(lines: { unit_label?: string | null }[]): string[] {
  const seen: string[] = [];
  for (const l of lines) {
    const label = l.unit_label?.trim();
    // "Portfolio": fees entered on the statement, on no one unit.
    if (label && label !== "Portfolio" && !seen.includes(label)) seen.push(label);
  }
  return seen;
}

/** An owner stay on a statement (0085): no rent, shown with its dates. */
export interface StatementOwnerStay {
  unit_id: string;
  unit_label: string | null;
  note: string | null;
  start_date: string;
  /** The day it ends, or the day after the period: no night that day. */
  end_date: string;
  nights: number;
}

/** The owner stays a statement keeps (owner_statements.owner_stays). */
export function statementOwnerStays(statement: { owner_stays?: unknown }): StatementOwnerStay[] {
  return Array.isArray(statement.owner_stays) ? (statement.owner_stays as StatementOwnerStay[]) : [];
}

/**
 * Who stayed, from the note the stay was recorded with: "Mato. Owner's friend"
 * reads "Mato (Owner's friend)". A note without that shape is shown as it is.
 */
export function ownerStayLabel(note: string | null | undefined): string {
  const text = (note ?? "").trim().replace(/\.+$/, "");
  if (!text) return "Owner stay";
  const m = text.match(/^([^.()]+?)\s*[.,\-–]\s+(.+)$/);
  return m ? `${m[1]} (${m[2]})` : text;
}

/** An owner stay's check-out as the statement shows it, like a booking's: at most the period's last day. */
export const ownerStayCheckOut = (stay: StatementOwnerStay, periodEnd: string) =>
  stay.end_date > periodEnd ? periodEnd : stay.end_date;

/** A row of the booking breakdown: a booking, or an owner stay at AED 0 (0085). */
export type BreakdownRow<L> =
  | { kind: "booking"; line: L; checkIn: string | null; checkOut: string }
  | { kind: "owner_stay"; stay: StatementOwnerStay; checkIn: string; checkOut: string };

/**
 * The booking breakdown's rows: the bookings and the owner stays together, by
 * check-in, each with its dates inside the statement period.
 */
export function breakdownRows<L extends { check_in: string | null; check_out: string | null; entry_date: string }>(
  income: L[],
  ownerStays: StatementOwnerStay[],
  periodStart: string,
  periodEnd: string
): BreakdownRow<L>[] {
  const rows: BreakdownRow<L>[] = [
    ...income.map((line) => ({ kind: "booking" as const, line, ...stayInPeriod(line, periodStart, periodEnd) })),
    ...ownerStays.map((stay) => ({
      kind: "owner_stay" as const,
      stay,
      checkIn: stay.start_date,
      checkOut: ownerStayCheckOut(stay, periodEnd),
    })),
  ];
  // Stable: bookings keep their order among themselves.
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => (a.row.checkIn ?? a.row.checkOut).localeCompare(b.row.checkIn ?? b.row.checkOut) || a.i - b.i)
    .map(({ row }) => row);
}

/** The nights of the owner stays on a statement. */
export const ownerStayNights = (stays: StatementOwnerStay[]) => stays.reduce((n, s) => n + Number(s.nights), 0);
