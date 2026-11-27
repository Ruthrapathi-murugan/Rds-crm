import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Download, PieChart, Receipt, Wallet } from "lucide-react";
import { BarList } from "@/components/charts/charts";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { MonthPicker } from "@/components/common/month-picker";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { DataCard } from "@/components/data-table/data-card";
import { CardsSkeleton } from "@/components/data-table/table-skeleton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { formatMonthKey, isMonthKey, monthBounds, monthKeyOf } from "@/lib/hr/calendar";
import { firstParam, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { formatINR } from "@/lib/utils/money";
import { expenseCategoryReport } from "@/services/accounts/expense.service";

export const metadata: Metadata = { title: "Monthly expense report" };

async function Report({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  await connection();
  const sp = await searchParams;
  const current = monthKeyOf(new Date());
  const requested = firstParam(sp, "month");
  const month = isMonthKey(requested) ? requested : current;
  const { start, end } = monthBounds(month);
  const rows = await expenseCategoryReport({ from: start, to: end });
  const active = rows.filter((r) => r.count > 0);
  const sum = (k: "amountPaise" | "gstPaise" | "totalPaise" | "paidPaise" | "unpaidPaise") => active.reduce((t, r) => t + r[k], 0);
  const exportHref = (format: string) => `/api/accounts/expenses/report/export?month=${month}&format=${format}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="animate-fade-up flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <MonthPicker month={month} max={current} />
        <div className="flex flex-wrap gap-2">
          {(["xlsx", "pdf", "csv"] as const).map((format) => (
            <Button key={format} asChild variant="outline" size="sm">
              <a href={exportHref(format)} download>
                <Download className="size-4" aria-hidden="true" /> {format === "xlsx" ? "Excel" : format.toUpperCase()}
              </a>
            </Button>
          ))}
        </div>
      </div>
      <div className="stagger grid gap-4 sm:grid-cols-3">
        <StatCard label="Total expenses" value={sum("totalPaise")} format="inr" icon={Receipt} hint={`${active.reduce((t, r) => t + r.count, 0)} bills in ${formatMonthKey(month)}`} />
        <StatCard label="Paid" value={sum("paidPaise")} format="inr" icon={Wallet} accent="success" />
        <StatCard label="GST input credit" value={sum("gstPaise")} format="inr" icon={PieChart} accent="info" />
      </div>
      <Card className="animate-fade-up">
        <CardHeader>
          <CardTitle>Expenses by category</CardTitle>
          <CardDescription>By expense date, including GST. Rejected and cancelled expenses are excluded.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {active.length === 0 ? (
            <EmptyState icon={Receipt} title={`No expenses in ${formatMonthKey(month)}`} />
          ) : (
            <>
              <BarList format="inr" seriesLabel="Total" data={[...active].sort((a, b) => b.totalPaise - a.totalPaise).map((r) => ({ label: r.label, value: r.totalPaise, note: `${r.count} bill${r.count === 1 ? "" : "s"}` }))} />
              <DataCard className="shadow-none">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead>Category</TableHead>
                      <TableHead className="text-right">Bills</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">Amount</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">GST</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="hidden text-right md:table-cell">Unpaid</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {active.map((r) => (
                      <TableRow key={r.category}>
                        <TableCell>{r.label}</TableCell>
                        <TableCell className="text-right">{r.count}</TableCell>
                        <TableCell className="hidden text-right sm:table-cell">{formatINR(r.amountPaise)}</TableCell>
                        <TableCell className="hidden text-right sm:table-cell">{formatINR(r.gstPaise)}</TableCell>
                        <TableCell className="text-right font-medium">{formatINR(r.totalPaise)}</TableCell>
                        <TableCell className="hidden text-right md:table-cell">{formatINR(r.unpaidPaise)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell className="font-semibold">Total</TableCell>
                      <TableCell className="text-right">{active.reduce((t, r) => t + r.count, 0)}</TableCell>
                      <TableCell className="hidden text-right sm:table-cell">{formatINR(sum("amountPaise"))}</TableCell>
                      <TableCell className="hidden text-right sm:table-cell">{formatINR(sum("gstPaise"))}</TableCell>
                      <TableCell className="text-right font-semibold">{formatINR(sum("totalPaise"))}</TableCell>
                      <TableCell className="hidden text-right md:table-cell">{formatINR(sum("unpaidPaise"))}</TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </DataCard>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function ExpenseReportPage(props: PageProps<"/accounts/expenses/report">) {
  return (
    <>
      <PageHeader back={{ href: "/accounts/expenses", label: "Expenses" }} title="Monthly expense report" description="Where the money went this month, by category." />
      <Suspense fallback={<CardsSkeleton count={3} />}>
        <Report searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
