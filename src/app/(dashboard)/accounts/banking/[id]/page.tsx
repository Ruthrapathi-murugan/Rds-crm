import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowDownLeft, ArrowUpRight, History, Scale, Wallet } from "lucide-react";
import { AccessDenied } from "@/components/common/access-denied";
import { DetailList } from "@/components/common/detail-list";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { StatusBadge } from "@/components/common/status-badge";
import { MoneyAccountActions } from "@/components/banking/money-account-actions";
import { DataCard } from "@/components/data-table/data-card";
import { ListPagination } from "@/components/data-table/list-pagination";
import { ListBody, ListView } from "@/components/data-table/list-view";
import { DetailSkeleton } from "@/components/data-table/table-skeleton";
import { RangePicker } from "@/components/reports/range-picker";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { FINANCIAL_ACCOUNT_TYPE_LABELS, JOURNAL_SOURCE_LABELS } from "@/lib/constants";
import { firstParam, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { resolveReportRange } from "@/lib/report-range";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime, toDateInputValue } from "@/lib/utils/date";
import { formatINR, paiseToInput } from "@/lib/utils/money";
import { getMoneyAccount, journalSourceHref, moneyAccountLedger } from "@/services/accounts/banking.service";

export const metadata: Metadata = { title: "Bank account" };

async function AccountDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const account = await getMoneyAccount(id);
  if (!account) notFound();
  const range = resolveReportRange(sp);
  const ledger = await moneyAccountLedger(account.id, range);

  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(ledger.lines.length / pageSize));
  const page = Math.min(pageCount, Math.max(1, Number(firstParam(sp, "page")) || 1));
  const lines = ledger.lines.slice((page - 1) * pageSize, page * pageSize);
  const exportQuery = range.preset ? `range=${range.preset}` : `from=${range.fromInput}&to=${range.toInput}`;

  return (
    <>
      <PageHeader
        back={{ href: "/accounts/banking", label: "Bank & Cash" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {account.name}
            {account.isDefault && <StatusBadge tone="primary">Default {account.type}</StatusBadge>}
            {!account.isActive && <StatusBadge tone="muted">Inactive</StatusBadge>}
          </span>
        }
        description={[FINANCIAL_ACCOUNT_TYPE_LABELS[account.type], account.bankName, account.accountNumberMasked].filter(Boolean).join(" · ")}
        actions={
          <MoneyAccountActions
            account={{ id: account.id, name: account.name, isActive: account.isActive, isDefault: account.isDefault, type: account.type }}
            exportQuery={exportQuery}
            formValues={{
              name: account.name,
              type: account.type,
              bankName: account.bankName,
              accountHolderName: account.accountHolderName,
              accountNumber: account.accountNumber,
              ifsc: account.ifsc,
              branch: account.branch,
              upiId: account.upiId,
              openingBalance: paiseToInput(account.openingBalancePaise),
              openingDate: toDateInputValue(account.openingDate),
              notes: account.notes,
            }}
            permissions={{ write: hasPermission(user, "accounts:write"), reconcile: hasPermission(user, "journals:write") }}
          />
        }
      />

      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Current balance" value={account.balancePaise} format="inr" icon={Wallet} accent={account.balancePaise < 0 ? "danger" : "primary"} />
        <StatCard label="Money in (period)" value={ledger.inPaise} format="inr" icon={ArrowDownLeft} accent="success" />
        <StatCard label="Money out (period)" value={ledger.outPaise} format="inr" icon={ArrowUpRight} accent="warning" />
        <StatCard
          label="Last reconciled balance"
          value={account.lastReconciledBalancePaise ?? 0}
          format="inr"
          icon={Scale}
          accent="info"
          hint={account.lastReconciledStatementDate ? `Statement of ${formatDate(account.lastReconciledStatementDate)}` : "Not reconciled yet"}
        />
      </div>

      <div className="stagger grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <History className="size-5" aria-hidden="true" /> Transaction history
            </h2>
            <RangePicker preset={range.preset} from={range.fromInput} to={range.toInput} />
          </div>
          <ListView>
            <ListBody>
              <DataCard>
                {ledger.lines.length === 0 ? (
                  <EmptyState icon={History} title="No transactions in this period" description="Try a longer period." />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/40 hover:bg-muted/40">
                        <TableHead>Date</TableHead>
                        <TableHead>Details</TableHead>
                        <TableHead className="text-right">In</TableHead>
                        <TableHead className="text-right">Out</TableHead>
                        <TableHead className="hidden text-right sm:table-cell">Balance</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lines.map((l) => (
                        <TableRow key={l.lineId}>
                          <TableCell className="whitespace-nowrap">{formatDate(l.date)}</TableCell>
                          <TableCell className="max-w-80">
                            <Link href={journalSourceHref(l.sourceType, l.sourceId, l.entryId)} className="hover:text-primary block truncate font-medium">
                              {l.narration}
                            </Link>
                            <span className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-xs">
                              <Link href={`/accounts/banking/journals/${l.entryId}`} className="hover:text-primary hover:underline">
                                {l.entryNumber}
                              </Link>
                              <span>· {JOURNAL_SOURCE_LABELS[l.sourceType]}</span>
                              {l.reconciled && <span className="text-emerald-700 dark:text-emerald-400">· Reconciled</span>}
                            </span>
                          </TableCell>
                          <TableCell className="text-right font-medium whitespace-nowrap text-emerald-700 tabular-nums dark:text-emerald-400">
                            {l.debitPaise ? formatINR(l.debitPaise) : ""}
                          </TableCell>
                          <TableCell className="text-right font-medium whitespace-nowrap tabular-nums">{l.creditPaise ? formatINR(l.creditPaise) : ""}</TableCell>
                          <TableCell className={cn("hidden text-right whitespace-nowrap tabular-nums sm:table-cell", l.balancePaise < 0 && "text-destructive")}>
                            {formatINR(l.balancePaise)}
                          </TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableCell colSpan={2} className="text-muted-foreground text-sm">
                          Opening balance on {formatDate(range.from)}
                        </TableCell>
                        <TableCell colSpan={3} className="text-right font-medium tabular-nums">
                          {formatINR(ledger.openingPaise)}
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                )}
              </DataCard>
            </ListBody>
            {ledger.lines.length > pageSize && (
              <ListPagination page={page} pageCount={pageCount} pageSize={pageSize} total={ledger.lines.length} noun="transactions" />
            )}
          </ListView>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Account details</CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList
              columns={1}
              items={[
                ...(account.type === "bank"
                  ? [
                      { label: "Bank", value: account.bankName },
                      { label: "Account holder", value: account.accountHolderName },
                      { label: "Account number", value: account.accountNumberMasked },
                      { label: "IFSC", value: account.ifsc },
                      { label: "Branch", value: account.branch },
                      { label: "UPI ID", value: account.upiId },
                    ]
                  : []),
                { label: "Opening balance", value: `${formatINR(account.openingBalancePaise)} on ${formatDate(account.openingDate)}` },
                { label: "Last reconciliation", value: account.lastReconciledAt ? formatDateTime(account.lastReconciledAt) : null },
                { label: "Notes", value: account.notes },
              ]}
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}

export default function MoneyAccountPage(props: PageProps<"/accounts/banking/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <AccountDetail params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
