import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AlertTriangle, Info, Landmark, Receipt, ReceiptIndianRupee, Scale } from "lucide-react";
import { ExportButtons } from "@/components/accounts-reports/export-buttons";
import { PeriodFilter } from "@/components/accounts-reports/period-filter";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { DataCard } from "@/components/data-table/data-card";
import { CardsSkeleton } from "@/components/data-table/table-skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isPeriod, resolvePeriod, type Period, type ResolvedPeriod } from "@/lib/accounts/period";
import { requireUser } from "@/lib/auth/current-user";
import { firstParam, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils/date";
import { formatBasisPoints, formatINR } from "@/lib/utils/money";
import { gstSummary } from "@/services/accounts/gst.service";

export const metadata: Metadata = { title: "GST & Tax Management" };

const GST_PERIODS: readonly Period[] = ["month", "quarter", "year"];
const head = "bg-muted/40 hover:bg-muted/40";

function periodFrom(sp: SearchParamsRecord): ResolvedPeriod {
  const p = firstParam(sp, "period");
  return resolvePeriod(isPeriod(p) && GST_PERIODS.includes(p) ? p : "month", firstParam(sp, "date"));
}

async function HeaderActions({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return null;
  const period = periodFrom(await searchParams);
  return <PeriodFilter period={period.period} anchor={period.anchor} label={period.label} periods={GST_PERIODS} />;
}

function Section({
  title,
  description,
  report,
  params,
  children,
}: {
  title: string;
  description?: string;
  report: string;
  params: Record<string, string>;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1.5">
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        <ExportButtons report={report} params={params} />
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const amount = (paise: number) => <span className={cn("tabular-nums", paise < 0 && "text-emerald-700 dark:text-emerald-400")}>{formatINR(paise)}</span>;

async function GstContent({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const period = periodFrom(await searchParams);
  const r = await gstSummary({ from: period.from, to: period.to });
  const params = { from: period.fromKey, to: period.toKey };
  const t = r.totals;

  return (
    <div className="flex flex-col gap-6">
      <div className="animate-fade-up flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          A working summary for preparing your returns ({period.label}). GSTR-1 and GSTR-3B are filed on the GST portal. Output tax comes from issued
          invoices; input tax credit from paid expenses with GST.
        </p>
      </div>

      {r.unpostedOutputPaise !== 0 && (
        <div className="animate-fade-up text-destructive flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm dark:border-red-500/30 dark:bg-red-500/10">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            Tax on issued invoices ({formatINR(t.invoiceTaxPaise)}) differs from the GST ledger ({formatINR(t.outputPaise)}). Some older invoices may not
            be posted yet — use{" "}
            <Link href="/accounts/settings" className="font-medium underline underline-offset-2">
              Accounts Settings → Post existing invoices &amp; payments
            </Link>
            .
          </p>
        </div>
      )}

      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Output GST" value={t.outputPaise} format="inr" icon={ReceiptIndianRupee} hint={`CGST ${formatINR(t.cgstPaise)} · SGST ${formatINR(t.sgstPaise)} · IGST ${formatINR(t.igstPaise)}`} />
        <StatCard label="Input tax credit" value={t.inputPaise} format="inr" icon={Receipt} accent="success" hint={`${r.inputCredits.length} expense bill(s)`} />
        <StatCard
          label={t.netPayablePaise >= 0 ? "Net GST payable" : "Excess credit (carry forward)"}
          value={Math.abs(t.netPayablePaise)}
          format="inr"
          icon={Scale}
          accent={t.netPayablePaise > 0 ? "warning" : "success"}
          hint="Output GST − input tax credit"
        />
        <StatCard label="Taxable outward supplies" value={t.taxablePaise} format="inr" icon={Landmark} accent="info" hint={`B2B ${formatINR(t.b2bTaxablePaise)} · B2C ${formatINR(t.b2cTaxablePaise)}`} />
      </div>

      <div className="stagger flex flex-col gap-6">
        <Section title="Monthly GST" description="From the GST ledger accounts" report="gst" params={params}>
          <DataCard className="shadow-none">
            <Table>
              <TableHeader>
                <TableRow className={head}>
                  <TableHead>Month</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">CGST</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">SGST</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">IGST</TableHead>
                  <TableHead className="text-right">Output</TableHead>
                  <TableHead className="text-right">Input credit</TableHead>
                  <TableHead className="text-right">Net payable</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.monthly.map((m) => (
                  <TableRow key={m.month}>
                    <TableCell>{m.label}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatINR(m.cgstPaise)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatINR(m.sgstPaise)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatINR(m.igstPaise)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatINR(m.outputPaise)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatINR(m.inputPaise)}</TableCell>
                    <TableCell className="text-right font-medium">{amount(m.netPayablePaise)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-semibold">Total</TableCell>
                  <TableCell className="hidden text-right font-semibold sm:table-cell">{formatINR(t.cgstPaise)}</TableCell>
                  <TableCell className="hidden text-right font-semibold sm:table-cell">{formatINR(t.sgstPaise)}</TableCell>
                  <TableCell className="hidden text-right font-semibold sm:table-cell">{formatINR(t.igstPaise)}</TableCell>
                  <TableCell className="text-right font-semibold">{formatINR(t.outputPaise)}</TableCell>
                  <TableCell className="text-right font-semibold">{formatINR(t.inputPaise)}</TableCell>
                  <TableCell className="text-right font-semibold">{amount(t.netPayablePaise)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </DataCard>
          <p className="text-muted-foreground mt-2 text-xs">A negative net amount is excess input credit that can be carried forward.</p>
        </Section>

        <Section title="Outward supplies by rate" description="GSTR-1 style summary of issued invoice lines (B2B = customer has a GSTIN)" report="gst-rates" params={params}>
          {r.byRate.length === 0 ? (
            <EmptyState icon={ReceiptIndianRupee} title="No invoices issued in this period" />
          ) : (
            <DataCard className="shadow-none">
              <Table>
                <TableHeader>
                  <TableRow className={head}>
                    <TableHead>Supply</TableHead>
                    <TableHead>Rate</TableHead>
                    <TableHead className="text-right">Taxable value</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">CGST</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">SGST</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">IGST</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {r.byRate.map((x) => (
                    <TableRow key={`${x.supply}-${x.rateBps}`}>
                      <TableCell className="font-medium">{x.supply === "b2b" ? "B2B" : "B2C"}</TableCell>
                      <TableCell>{formatBasisPoints(x.rateBps)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatINR(x.taxablePaise)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatINR(x.cgstPaise)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatINR(x.sgstPaise)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatINR(x.igstPaise)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </DataCard>
          )}
        </Section>

        <div className="grid gap-6 xl:grid-cols-2">
          <Section title="B2B invoices" description="Invoices to GST-registered customers" report="gst-b2b" params={params}>
            {r.b2bInvoices.length === 0 ? (
              <EmptyState icon={ReceiptIndianRupee} title="No B2B invoices in this period" />
            ) : (
              <DataCard className="shadow-none">
                <Table>
                  <TableHeader>
                    <TableRow className={head}>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead className="text-right">Taxable</TableHead>
                      <TableHead className="text-right">Tax</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {r.b2bInvoices.map((x) => (
                      <TableRow key={x.id}>
                        <TableCell>
                          <Link href={`/invoices/${x.id}`} className="text-primary font-medium hover:underline">
                            {x.invoiceNumber}
                          </Link>
                          <span className="text-muted-foreground block text-xs">{formatDate(x.issueDate)}</span>
                        </TableCell>
                        <TableCell className="max-w-56">
                          <span className="block truncate">{x.customer}</span>
                          <span className="text-muted-foreground block truncate text-xs">{x.gstin}</span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatINR(x.taxablePaise)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatINR(x.cgstPaise + x.sgstPaise + x.igstPaise)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </DataCard>
            )}
          </Section>
          <Section title="Input tax credit register" description="Paid expenses with GST charged by the vendor" report="gst-itc" params={params}>
            {r.inputCredits.length === 0 ? (
              <EmptyState icon={Receipt} title="No GST on paid expenses in this period" />
            ) : (
              <DataCard className="shadow-none">
                <Table>
                  <TableHeader>
                    <TableRow className={head}>
                      <TableHead>Vendor</TableHead>
                      <TableHead className="hidden sm:table-cell">Paid</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="text-right">GST</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {r.inputCredits.map((x) => (
                      <TableRow key={x.id}>
                        <TableCell className="max-w-56">
                          <span className="block truncate font-medium">{x.vendorName || x.description}</span>
                          <span className="text-muted-foreground block truncate text-xs">
                            {x.expenseNumber}
                            {x.vendorGstin ? ` · ${x.vendorGstin}` : " · no GSTIN"}
                            {x.billNumber ? ` · Bill ${x.billNumber}` : ""}
                          </span>
                        </TableCell>
                        <TableCell className="hidden whitespace-nowrap sm:table-cell">{formatDate(x.date)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatINR(x.amountPaise)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatINR(x.gstPaise)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </DataCard>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

export default function GstPage(props: PageProps<"/accounts/gst">) {
  return (
    <>
      <PageHeader
        title="GST & Tax Management"
        description="Output GST, input tax credit and net payable — ready for GSTR-1 and GSTR-3B."
        actions={
          <Suspense fallback={null}>
            <HeaderActions searchParams={props.searchParams} />
          </Suspense>
        }
      />
      <Suspense fallback={<CardsSkeleton count={4} />}>
        <GstContent searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
