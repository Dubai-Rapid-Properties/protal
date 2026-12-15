import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCapability } from "@/lib/auth/session";
import { PageHeader, EmptyState, Money } from "@/components/domain/shared";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatPeriod } from "@/lib/dates";
import { statementProfit, type ProfitLine } from "@/lib/statements/profit";

export const metadata = { title: "Company profit" };

/**
 * What D|R|P keeps from each owner statement, property by property (0077):
 * the management fee before VAT plus the booking adjustments. Only the people
 * in company_settings.profit_viewer_ids reach this page.
 */
export default async function CompanyProfitPage() {
  await requireCapability("statements.view");
  const supabase = await createClient();
  const { data: allowed } = await supabase.rpc("can_see_company_profit");
  if (allowed !== true) notFound();

  const { data: statements } = await supabase
    .from("owner_statements")
    .select("id, statement_number, period_start, period_end, status, owners(full_name)")
    .neq("status", "void")
    .order("period_end", { ascending: false })
    .limit(200);
  const ids = (statements ?? []).map((s) => s.id);
  const { data: lines } = ids.length
    ? await supabase
        .from("owner_statement_lines")
        .select("statement_id, direction, category_code, unit_label, amount_aed, mgmt_fee_aed, mgmt_fee_vat_aed, deduction_aed")
        .in("statement_id", ids)
    : { data: [] };

  const byStatement = new Map<string, ProfitLine[]>();
  for (const l of lines ?? []) byStatement.set(l.statement_id, [...(byStatement.get(l.statement_id) ?? []), l]);

  const rows = (statements ?? []).flatMap((s) =>
    statementProfit(byStatement.get(s.id) ?? []).rows.map((r) => ({ statement: s, ...r }))
  );
  // Totals per statement cycle, newest first. Statements are grouped by the
  // month their period ends in, so a cycle whose dates were moved by a day or
  // two (16 Nov - 17 Dec, 19 Nov - 15 Dec) still counts with 16 Nov - 15 Dec.
  type Row = (typeof rows)[number];
  const periods = new Map<string, { label: string; statements: Set<string>; rows: Row[]; fee: number; adjustments: number; profit: number }>();
  for (const r of rows) {
    const key = r.statement.period_end.slice(0, 7);
    const t = periods.get(key) ?? { label: cycleLabel(key), statements: new Set<string>(), rows: [] as Row[], fee: 0, adjustments: 0, profit: 0 };
    t.statements.add(r.statement.id);
    t.rows.push(r);
    periods.set(key, { ...t, fee: t.fee + r.fee, adjustments: t.adjustments + r.adjustments, profit: t.profit + r.profit });
  }

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Finance", href: "/finance" }, { label: "Owner statements", href: "/finance/statements" }]}
        title="Company profit"
        description="What D|R|P keeps from each owner statement, per property: the management fee before VAT plus the booking adjustments. Only you can see this page."
      />
      {rows.length === 0 ? (
        <EmptyState title="No profit to show yet" description="It appears here as statements are generated." />
      ) : (
        <div className="space-y-5">
          <Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Period</TableHead>
                  <TableHead className="text-right">Mgmt fee</TableHead>
                  <TableHead className="text-right">Adjustments</TableHead>
                  <TableHead className="text-right">Profit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...periods].map(([key, t]) => (
                  <TableRow key={key}>
                    <TableCell>
                      <div className="font-medium whitespace-nowrap">{t.label}</div>
                      <div className="text-xs text-muted-foreground">
                        {t.statements.size} statement{t.statements.size === 1 ? "" : "s"}
                      </div>
                    </TableCell>
                    <TableCell className="text-right"><Money amount={t.fee} /></TableCell>
                    <TableCell className="text-right"><Money amount={t.adjustments} /></TableCell>
                    <TableCell className="text-right font-medium"><Money amount={t.profit} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          {/* The statements of each cycle, one card per month. */}
          {[...periods].map(([key, t]) => (
            <Card key={key}>
              <CardHeader className="flex flex-row items-baseline justify-between gap-4 space-y-0">
                <CardTitle className="text-base">{t.label}</CardTitle>
                <span className="text-sm text-muted-foreground">
                  {t.statements.size} statement{t.statements.size === 1 ? "" : "s"} · Profit{" "}
                  <span className="font-medium text-foreground"><Money amount={t.profit} /></span>
                </span>
              </CardHeader>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Statement</TableHead>
                    <TableHead>Owner</TableHead>
                    <TableHead>Property</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead className="text-right">Mgmt fee</TableHead>
                    <TableHead className="text-right">Adjustments</TableHead>
                    <TableHead className="text-right">Profit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {t.rows.map((r) => (
                    <TableRow key={`${r.statement.id}-${r.property}`}>
                      <TableCell>
                        <Link href={`/finance/statements/${r.statement.id}`} className="font-medium hover:underline">
                          {r.statement.statement_number}
                        </Link>
                      </TableCell>
                      <TableCell>{r.statement.owners?.full_name}</TableCell>
                      <TableCell>{r.property}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatPeriod(r.statement.period_start, r.statement.period_end)}</TableCell>
                      <TableCell className="text-right"><Money amount={r.fee} /></TableCell>
                      <TableCell className="text-right"><Money amount={r.adjustments} /></TableCell>
                      <TableCell className="text-right font-medium"><Money amount={r.profit} /></TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="bg-muted/40">
                    <TableCell colSpan={4} className="font-medium">Total {t.label}</TableCell>
                    <TableCell className="text-right font-medium"><Money amount={t.fee} /></TableCell>
                    <TableCell className="text-right font-medium"><Money amount={t.adjustments} /></TableCell>
                    <TableCell className="text-right font-medium"><Money amount={t.profit} /></TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

/** "2026-12" -> "Nov – Dec 2026": the statement cycle that ends in that month. */
function cycleLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  const end = new Date(y, m - 1, 1);
  const start = new Date(y, m - 2, 1);
  const short = (d: Date) => d.toLocaleString("en-GB", { month: "short" });
  return start.getFullYear() === end.getFullYear()
    ? `${short(start)} – ${short(end)} ${y}`
    : `${short(start)} ${start.getFullYear()} – ${short(end)} ${y}`;
}
