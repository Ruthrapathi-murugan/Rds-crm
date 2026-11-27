import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AlertTriangle, Clock, FileDown, IndianRupee, Plus, Receipt, Wallet } from "lucide-react";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { EnumBadge } from "@/components/common/status-badge";
import { InvoiceReminderButton } from "@/components/banking/invoice-reminder-button";
import { DataCard } from "@/components/data-table/data-card";
import { CardsSkeleton } from "@/components/data-table/table-skeleton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS } from "@/lib/constants";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";
import { PAYMENT_STATUS_TONES } from "@/lib/status-tones";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { billingOverview } from "@/services/accounts/billing.service";

export const metadata: Metadata = { title: "Invoices & Payments" };

async function HeaderActions() {
  const user = await requireUser();
  return (
    <>
      {hasPermission(user, "payments:read") && (
        <Button asChild variant="outline">
          <Link href="/payments">
            <Wallet className="size-4" aria-hidden="true" /> Payments
          </Link>
        </Button>
      )}
      {hasPermission(user, "invoices:read") && (
        <Button asChild variant="outline">
          <Link href="/invoices">
            <Receipt className="size-4" aria-hidden="true" /> All invoices
          </Link>
        </Button>
      )}
      {hasPermission(user, "invoices:write") && (
        <Button asChild>
          <Link href="/invoices/new">
            <Plus className="size-4" aria-hidden="true" /> New invoice
          </Link>
        </Button>
      )}
    </>
  );
}

async function Billing() {
  const user = await requireUser();
  if (!hasAnyPermission(user, ["invoices:read", "payments:read"])) return <AccessDenied />;
  const data = await billingOverview(user);
  const canRemind = hasPermission(user, "invoices:write");
  const canSeeInvoices = hasPermission(user, "invoices:read");

  return (
    <div className="stagger flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Invoiced this month" value={data.invoicedThisMonthPaise} format="inr" icon={Receipt} href={canSeeInvoices ? "/invoices" : undefined} />
        <StatCard label="Received this month" value={data.receivedThisMonthPaise} format="inr" icon={IndianRupee} accent="success" />
        <StatCard label="Pending client payments" value={data.outstandingPaise} format="inr" icon={Clock} accent="warning" hint={`${data.outstanding.length} unpaid invoices`} />
        <StatCard
          label="Overdue"
          value={data.overduePaise}
          format="inr"
          icon={AlertTriangle}
          accent={data.overdueCount ? "danger" : "info"}
          hint={`${data.overdueCount} invoice${data.overdueCount === 1 ? "" : "s"} past due`}
        />
      </div>

      {canSeeInvoices && (
        <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-5">
          {data.buckets.map((b, i) => (
            <Card key={b.key} className={cn("gap-1 p-4", i > 0 && b.totalPaise > 0 && "border-red-200 dark:border-red-500/40")}>
              <p className="text-muted-foreground text-xs font-medium">{b.label}</p>
              <p className={cn("text-lg font-semibold tabular-nums", i > 0 && b.totalPaise > 0 && "text-destructive")}>{formatINR(b.totalPaise)}</p>
              <p className="text-muted-foreground text-xs">
                {b.count} invoice{b.count === 1 ? "" : "s"}
              </p>
            </Card>
          ))}
        </div>
      )}

      {canSeeInvoices && (
        <Card>
          <CardHeader>
            <CardTitle>Outstanding invoices</CardTitle>
            <CardDescription>Most overdue first. Reminders email the invoice PDF to the client.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.outstanding.length === 0 ? (
              <EmptyState icon={Wallet} title="Nothing outstanding" description="Every issued invoice is fully paid." />
            ) : (
              <DataCard className="shadow-none">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead>Invoice</TableHead>
                      <TableHead className="hidden md:table-cell">Due</TableHead>
                      <TableHead>Ageing</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                      <TableHead className="text-right">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.outstanding.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="max-w-64">
                          <Link href={`/invoices/${r.id}`} className="text-primary font-medium hover:underline">
                            {r.invoiceNumber}
                          </Link>
                          <span className="text-muted-foreground block truncate text-xs">
                            {r.customerName}
                            {r.lastEmailedAt && ` · last emailed ${formatDate(r.lastEmailedAt)}`}
                          </span>
                        </TableCell>
                        <TableCell className={cn("hidden whitespace-nowrap md:table-cell", r.daysOverdue > 0 && "text-destructive")}>{formatDate(r.dueDate)}</TableCell>
                        <TableCell className={cn("whitespace-nowrap", r.daysOverdue > 0 ? "text-destructive" : "text-muted-foreground")}>
                          {r.daysOverdue > 0 ? `${r.daysOverdue} days overdue` : "Not yet due"}
                        </TableCell>
                        <TableCell className="text-right font-medium whitespace-nowrap tabular-nums">{formatINR(r.balancePaise)}</TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <Button asChild variant="ghost" size="icon-sm" aria-label={`Download ${r.invoiceNumber} PDF`}>
                            <a href={`/api/invoices/${r.id}/pdf`} download>
                              <FileDown className="size-4" />
                            </a>
                          </Button>
                          {canRemind && (
                            <InvoiceReminderButton
                              invoice={{
                                id: r.id,
                                invoiceNumber: r.invoiceNumber,
                                customerName: r.customerName,
                                customerEmail: r.customerEmail,
                                balancePaise: r.balancePaise,
                                dueDate: r.dueDate,
                                daysOverdue: r.daysOverdue,
                              }}
                            />
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </DataCard>
            )}
          </CardContent>
        </Card>
      )}

      {hasPermission(user, "payments:read") && (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <CardTitle>Recent payments</CardTitle>
              <CardDescription>Each payment is posted to the ledger against its bank or cash account.</CardDescription>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/payments">Payment history</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {data.recentPayments.length === 0 ? (
              <EmptyState icon={IndianRupee} title="No payments recorded yet" />
            ) : (
              <DataCard className="shadow-none">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead>Payment</TableHead>
                      <TableHead className="hidden md:table-cell">Method</TableHead>
                      <TableHead className="hidden sm:table-cell">Status</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.recentPayments.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="max-w-64">
                          <a href={`/api/payments/${p.id}/receipt?inline=1`} target="_blank" rel="noopener noreferrer" className="hover:text-primary font-medium">
                            {p.paymentNumber}
                          </a>
                          <span className="text-muted-foreground block truncate text-xs">
                            {formatDate(p.paidAt)} · {p.customerName}
                            {p.invoiceNumber && ` · ${p.invoiceNumber}`}
                          </span>
                        </TableCell>
                        <TableCell className="text-muted-foreground hidden md:table-cell">{PAYMENT_METHOD_LABELS[p.method]}</TableCell>
                        <TableCell className="hidden sm:table-cell">
                          <EnumBadge value={p.status} labels={PAYMENT_STATUS_LABELS} tones={PAYMENT_STATUS_TONES} />
                        </TableCell>
                        <TableCell className={cn("text-right font-medium whitespace-nowrap tabular-nums", p.status === "voided" && "line-through opacity-60")}>
                          {formatINR(p.amountPaise)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </DataCard>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function BillingPage() {
  return (
    <>
      <PageHeader
        title="Invoices & Payments"
        description="Receivables at a glance, payment reminders and recent payments. Invoices and payments are managed in the CRM's Finance section."
        actions={
          <Suspense fallback={null}>
            <HeaderActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardsSkeleton />}>
        <Billing />
      </Suspense>
    </>
  );
}
