import { cache } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCapability, getCompanySettings } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { Money, PageHeader } from "@/components/domain/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatementStatusBadge } from "@/components/domain/status-badge";
import { StatementDocument } from "@/components/domain/statement-document";
import { StatementActions } from "./statement-actions";
import { GenerateStatementDialog, type Draft } from "../generate-dialog";
import { canApproveStatements, canDeleteStatements } from "../../actions";
import { formatDateTime } from "@/lib/dates";
import { statementProfit } from "@/lib/statements/profit";

/** Shared by the page and its metadata, so the statement is fetched once. */
const getStatement = cache(async (id: string) => {
  const supabase = await createClient();
  const { data } = await supabase
    .from("owner_statements")
    .select("*, owners(id, full_name, email, phone, address_line, trn), units(id, unit_number, properties(name))")
    .eq("id", id)
    .maybeSingle();
  return data;
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = await getStatement(id);
  return { title: data?.statement_number ?? "Statement" };
}

export default async function StatementDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const [profile, settings, statement, { data: lines }] = await Promise.all([
    requireCapability("statements.view"),
    getCompanySettings(),
    getStatement(id),
    supabase
      .from("owner_statement_lines")
      .select("*")
      .eq("statement_id", id)
      .order("sort_order"),
  ]);

  if (!statement) notFound();
  const [canApprove, { data: seesProfit }] = await Promise.all([canApproveStatements(), supabase.rpc("can_see_company_profit")]);
  // What D|R|P keeps, per property (0077): only for the people allowed to see it.
  const profit = seesProfit === true ? statementProfit(lines ?? []) : null;
  const otherCharges = (Array.isArray(statement.other_charges) ? statement.other_charges : []) as {
    description: string;
    amount: number;
    pct?: number;
  }[];
  // Booking deductions (0061): the owner sees only the rent after them.
  const deducted = (lines ?? []).filter((l) => l.deduction_aed != null);
  // The booking's own fees taken off with it (0073): cleaning, guest fee, others.
  const feesOn = (l: { deduction_items: unknown }) =>
    (Array.isArray(l.deduction_items) ? l.deduction_items : []) as { description: string; amount: number }[];

  // Editable until the approver sends it to the owner (0086), also while it
  // waits for approval: the dialog opens on its figures.
  const editable = statement.status === "draft" && can(profile.role, "statements.issue");
  const editDraft: Draft | null = editable
    ? {
        ownerId: statement.owner_id,
        unitId: statement.unit_id ?? "",
        periodStart: statement.period_start,
        periodEnd: statement.period_end,
        feePct: statement.management_fee_pct != null ? String(Number(statement.management_fee_pct)) : "",
        feeVat: statement.fee_vat_applied ?? true,
        utilities: (lines ?? [])
          .filter((l) => l.category_code === "EXP-OTHER-FEES" && !l.ledger_entry_id)
          .map((l, key) => ({ key, description: l.description, amount: String(Number(l.amount_aed)), unit: "aed" as const })),
        // Entered on the statement (no ledger line), on its Maintenance row (0072).
        maintenance: (lines ?? [])
          .filter((l) => l.category_code === "EXP-MAINT" && !l.ledger_entry_id)
          .map((l, key) => ({ key, description: l.description, amount: String(Number(l.amount_aed)), unit: "aed" as const })),
        // Other fees are entered on each booking now.
        others: [],
        cuts: Object.fromEntries([
          // Taken off this statement (0076): still off when it is edited.
          ...(statement.excluded_entries ?? []).map((id) => [id, { value: "", unit: "aed" as const, exclude: true }]),
          ...deducted
            .filter((l) => l.ledger_entry_id)
            .map((l) => {
              const fees = feesOn(l);
              const named = (name: string) => fees.find((f) => f.description === name);
              // As entered (0075); before that, what is left once the fees are taken out.
              const entered = (l.adjustment ?? null) as { amount?: number; pct?: number; rent?: number; rate?: number; check_in?: string; check_out?: string } | null;
              const base = entered
                ? (entered.pct ?? entered.amount ?? 0)
                : Math.round((Number(l.deduction_aed) - fees.reduce((sum, f) => sum + Number(f.amount), 0)) * 100) / 100;
              return [
                l.ledger_entry_id as string,
                {
                  value: base === 0 ? "" : String(Math.abs(base)),
                  unit: entered?.pct != null ? ("pct" as const) : ("aed" as const),
                  add: base < 0,
                  cleaning: named("Cleaning fee") ? String(Number(named("Cleaning fee")!.amount)) : "",
                  guest: named("Guest fee") ? String(Number(named("Guest fee")!.amount)) : "",
                  // Every other fee on the booking, as one amount, with its name(s).
                  ...(() => {
                    const others = fees.filter((f) => f.description !== "Cleaning fee" && f.description !== "Guest fee");
                    const sum = others.reduce((total, f) => total + Number(f.amount), 0);
                    const names = others.map((f) => f.description).filter((d) => d !== "Other fees");
                    return {
                      other: sum > 0 ? String(Math.round(sum * 100) / 100) : "",
                      otherName: [...new Set(names)].join(", "),
                    };
                  })(),
                  ...(entered && (entered.rent != null || entered.check_in)
                    ? {
                        manual: true,
                        rent: entered.rent != null ? String(entered.rent) : String(Number(l.original_amount_aed)),
                        rate: entered.rate != null ? String(entered.rate) : "",
                        checkIn: entered.check_in ?? "",
                        checkOut: entered.check_out ?? "",
                      }
                    : {}),
                },
              ];
            }),
        ]),
      }
    : null;

  return (
    <>
      <div className="no-print">
        <PageHeader
          breadcrumb={[
            { label: "Finance", href: "/finance" },
            { label: "Statements", href: "/finance/statements" },
          ]}
          title={statement.statement_number}
          description={
            [statement.owners?.full_name, statement.units ? `${statement.units.properties?.name ?? ""} ${statement.units.unit_number}`.trim() : null]
              .filter(Boolean)
              .join(" · ") || undefined
          }
          actions={
            <StatementActions
              statementId={id}
              status={statement.status}
              submitted={!!statement.submitted_at}
              ownerEmail={statement.owners?.email ?? null}
              canIssue={can(profile.role, "statements.issue")}
              canApprove={canApprove}
              canDelete={await canDeleteStatements(profile.email)}
              editButton={
                editDraft && statement.owners ? (
                  <GenerateStatementDialog
                    owners={[
                      {
                        id: statement.owners.id,
                        full_name: statement.owners.full_name,
                        units: statement.units
                          ? [{ id: statement.units.id, label: `${statement.units.properties?.name ?? ""} ${statement.units.unit_number}`.trim() }]
                          : [],
                      },
                    ]}
                    vatRate={settings?.vat_rate}
                    edit={{ statementId: id, draft: editDraft }}
                  />
                ) : null
              }
            />
          }
        />
        <div className="mb-5">
          <StatementStatusBadge status={statement.status} submitted={!!statement.submitted_at} />
        </div>
        {statement.status === "draft" && statement.submitted_at && (
          <p className="mb-5 rounded-lg border border-[var(--border)] bg-[var(--muted)] p-3 text-sm">
            {canApprove
              ? `Waiting for your approval. Check the statement below and edit it if anything is wrong, then approve it to email it to ${statement.owners?.email ?? "the owner (no email on file)"}.`
              : `Sent for approval ${formatDateTime(statement.submitted_at)}. It can still be edited until the approver emails it to the owner.`}
          </p>
        )}
        {statement.status === "draft" && !statement.submitted_at && statement.return_note && (
          <p className="mb-5 rounded-lg border border-[var(--border)] bg-[var(--muted)] p-3 text-sm">
            Sent back by the approver: {statement.return_note}
          </p>
        )}
        {statement.sent_at && (
          <p className="mb-5 text-sm text-[var(--muted-foreground)]">
            Approved and sent to {statement.sent_to} on {formatDateTime(statement.sent_at)}.
          </p>
        )}
        {otherCharges.length > 0 && (
          <Card className="mb-5">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Other fees</CardTitle>
              <p className="text-xs text-[var(--muted-foreground)]">
                Staff only, for our own figures: never on the owner&apos;s statement.
              </p>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1 text-sm">
                {otherCharges.map((c, i) => (
                  <li key={i} className="flex justify-between gap-4">
                    <span>
                      {c.description}
                      {c.pct != null && (
                        <span className="text-[var(--muted-foreground)]"> ({Number(c.pct)}% of booking income)</span>
                      )}
                    </span>
                    <Money amount={c.amount} />
                  </li>
                ))}
                <li className="flex justify-between gap-4 border-t border-[var(--border)] pt-1 font-medium">
                  <span>Total</span>
                  <Money amount={statement.other_charges_aed} />
                </li>
              </ul>
            </CardContent>
          </Card>
        )}
        {deducted.length > 0 && (
          <Card className="mb-5">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Booking adjustments</CardTitle>
              <p className="text-xs text-[var(--muted-foreground)]">
                Staff only. Taken off (or added to) these bookings&apos; rent; the owner&apos;s statement shows the rent after them.
              </p>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1 text-sm">
                {deducted.map((l) => (
                  <li key={l.id} className="flex flex-wrap justify-between gap-x-4">
                    <span>
                      {l.guest_name || l.description}
                      {feesOn(l).length > 0 && (
                        <span className="block text-xs text-[var(--muted-foreground)]">
                          {feesOn(l)
                            .map((f) => `${f.description} ${Number(f.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}`)
                            .join(" · ")}
                        </span>
                      )}
                    </span>
                    <span className="tabular-nums text-[var(--muted-foreground)]">
                      <Money amount={l.original_amount_aed} /> {Number(l.deduction_aed) < 0 ? "+" : "−"}{" "}
                      <Money amount={Math.abs(Number(l.deduction_aed))} /> ={" "}
                      <span className="font-medium text-[var(--foreground)]">
                        <Money amount={l.amount_aed} />
                      </span>
                    </span>
                  </li>
                ))}
                <li className="flex justify-between gap-4 border-t border-[var(--border)] pt-1 font-medium">
                  <span>Total adjustment (− off, + on)</span>
                  <Money amount={deducted.reduce((sum, l) => sum + Number(l.deduction_aed), 0)} />
                </li>
              </ul>
            </CardContent>
          </Card>
        )}
        {profit && profit.rows.length > 0 && (
          <Card className="mb-5 border-emerald-300 bg-emerald-50/50 dark:border-emerald-900 dark:bg-emerald-950/20">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Company profit</CardTitle>
              <p className="text-xs text-[var(--muted-foreground)]">
                Only you can see this. Management fee before VAT (the VAT goes to the FTA) plus the booking adjustments
                taken off the owner&apos;s rent.
              </p>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[28rem] text-sm">
                <thead>
                  <tr className="text-left text-xs text-[var(--muted-foreground)]">
                    <th className="py-1 pr-3 font-medium">Property</th>
                    <th className="py-1 pr-3 text-right font-medium">Mgmt fee</th>
                    <th className="py-1 pr-3 text-right font-medium">Adjustments</th>
                    <th className="py-1 text-right font-medium">Profit</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {profit.rows.map((r) => (
                    <tr key={r.property} className="border-t border-[var(--border)]">
                      <td className="py-1.5 pr-3">{r.property}</td>
                      <td className="py-1.5 pr-3 text-right"><Money amount={r.fee} /></td>
                      <td className="py-1.5 pr-3 text-right"><Money amount={r.adjustments} /></td>
                      <td className="py-1.5 text-right font-medium"><Money amount={r.profit} /></td>
                    </tr>
                  ))}
                  {profit.rows.length > 1 && (
                    <tr className="border-t border-[var(--border)] font-medium">
                      <td className="py-1.5 pr-3">Total</td>
                      <td className="py-1.5 pr-3 text-right"><Money amount={profit.total.fee} /></td>
                      <td className="py-1.5 pr-3 text-right"><Money amount={profit.total.adjustments} /></td>
                      <td className="py-1.5 text-right"><Money amount={profit.total.profit} /></td>
                    </tr>
                  )}
                </tbody>
              </table>
              {profit.total.feeVat > 0 && (
                <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                  VAT on the fee, collected for the FTA and not counted as profit: <Money amount={profit.total.feeVat} />
                </p>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <StatementDocument
        statement={statement}
        lines={lines ?? []}
        owner={statement.owners}
        company={settings}
      />
    </>
  );
}
