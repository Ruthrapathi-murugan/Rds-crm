import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeftRight, Banknote, Landmark, Scale, Star, Wallet } from "lucide-react";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { StatusBadge } from "@/components/common/status-badge";
import { BankTransactionRowActions } from "@/components/banking/bank-transaction-row-actions";
import { NewBankTransactionMenu } from "@/components/banking/bank-transaction-sheet";
import { BankingTabs } from "@/components/banking/banking-tabs";
import { NewMoneyAccountButton } from "@/components/banking/money-account-form-sheet";
import { DataCard } from "@/components/data-table/data-card";
import { ListPagination } from "@/components/data-table/list-pagination";
import { ListToolbar } from "@/components/data-table/list-toolbar";
import { ListBody, ListView } from "@/components/data-table/list-view";
import { SortableHeader } from "@/components/data-table/sortable-header";
import { CardsSkeleton, TableSkeleton } from "@/components/data-table/table-skeleton";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { BANK_TRANSACTION_TYPE_LABELS, BANK_TRANSACTION_TYPES, optionsOf } from "@/lib/constants";
import { enumParam, firstParam, parseListParams, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { BANK_TRANSACTION_SORTS, listBankTransactions, listMoneyAccounts } from "@/services/accounts/banking.service";

export const metadata: Metadata = { title: "Bank & Cash" };

async function HeaderActions() {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:write")) return null;
  return (
    <>
      <NewMoneyAccountButton />
      <NewBankTransactionMenu />
    </>
  );
}

async function Accounts() {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const accounts = await listMoneyAccounts();
  const active = accounts.filter((a) => a.isActive);
  const bank = active.filter((a) => a.type === "bank").reduce((t, a) => t + a.balancePaise, 0);
  const cash = active.filter((a) => a.type === "cash").reduce((t, a) => t + a.balancePaise, 0);
  const unreconciled = active.filter((a) => a.type === "bank" && !a.lastReconciledAt).length;

  return (
    <div className="stagger flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total available" value={bank + cash} format="inr" icon={Wallet} hint="All active bank and cash accounts" />
        <StatCard label="Bank balance" value={bank} format="inr" icon={Landmark} accent="info" />
        <StatCard label="Cash in hand" value={cash} format="inr" icon={Banknote} accent="success" />
        <StatCard
          label="Never reconciled"
          value={unreconciled}
          icon={Scale}
          accent={unreconciled ? "warning" : "success"}
          hint="Bank accounts without a completed reconciliation"
        />
      </div>
      {accounts.length === 0 ? (
        <Card>
          <EmptyState
            icon={Landmark}
            title="No bank or cash accounts yet"
            description="Add your bank accounts and cash box with their opening balances. Every receipt and payment is then posted to one of them."
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {accounts.map((a) => (
            <Link
              key={a.id}
              href={`/accounts/banking/${a.id}`}
              className="focus-visible:ring-ring/50 rounded-2xl outline-none focus-visible:ring-[3px]"
            >
              <Card className={cn("hover-lift h-full gap-3 p-5", !a.isActive && "opacity-60")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-xl">
                      {a.type === "cash" ? <Banknote className="size-5" aria-hidden="true" /> : <Landmark className="size-5" aria-hidden="true" />}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-medium">{a.name}</p>
                      <p className="text-muted-foreground truncate text-xs">
                        {a.type === "cash" ? "Cash in hand" : [a.bankName, a.accountNumberMasked].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {a.isDefault && (
                      <StatusBadge tone="primary">
                        <Star className="size-3" aria-hidden="true" /> Default
                      </StatusBadge>
                    )}
                    {!a.isActive && <StatusBadge tone="muted">Inactive</StatusBadge>}
                  </div>
                </div>
                <p className={cn("text-2xl font-semibold tracking-tight tabular-nums", a.balancePaise < 0 && "text-destructive")}>
                  {formatINR(a.balancePaise)}
                </p>
                <p className="text-muted-foreground text-xs">
                  {a.lastReconciledStatementDate
                    ? `Reconciled to ${formatDate(a.lastReconciledStatementDate)}`
                    : a.type === "bank"
                      ? "Not reconciled yet"
                      : `Opened ${formatDate(a.openingDate)}`}
                </p>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

async function Transactions({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return null;
  const sp = await searchParams;
  const params = parseListParams(sp, { sortable: BANK_TRANSACTION_SORTS, defaultSort: "date", defaultPageSize: 10 });
  const filters = {
    type: enumParam(sp, "type", BANK_TRANSACTION_TYPES),
    status: enumParam(sp, "status", ["posted", "voided"] as const),
    account: firstParam(sp, "account"),
  };
  const [result, accounts] = await Promise.all([listBankTransactions(params, filters), listMoneyAccounts()]);
  const canWrite = hasPermission(user, "accounts:write");

  return (
    <section aria-labelledby="txn-title" className="flex flex-col gap-3">
      <div>
        <h2 id="txn-title" className="text-lg font-semibold tracking-tight">
          Deposits, withdrawals & transfers
        </h2>
        <p className="text-muted-foreground text-sm">
          Customer payments, income, expenses, salaries and loans post automatically — open an account to see every movement.
        </p>
      </div>
      <ListView defaultSort="date">
        <ListToolbar
          searchPlaceholder="Search number, description, reference…"
          filters={[
            { key: "type", label: "Types", options: optionsOf(BANK_TRANSACTION_TYPES, BANK_TRANSACTION_TYPE_LABELS) },
            { key: "account", label: "Accounts", options: accounts.map((a) => ({ value: a.id, label: a.name })) },
            { key: "status", label: "Statuses", options: [{ value: "posted", label: "Posted" }, { value: "voided", label: "Voided" }] },
          ]}
        />
        <ListBody>
          <DataCard>
            {result.rows.length === 0 ? (
              <EmptyState icon={ArrowLeftRight} title="No transactions found" description="Deposits, withdrawals and transfers you record appear here." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <SortableHeader field="date">Date</SortableHeader>
                    <TableHead>Transaction</TableHead>
                    <TableHead className="hidden md:table-cell">Accounts</TableHead>
                    <SortableHeader field="amountPaise" align="right">
                      Amount
                    </SortableHeader>
                    <TableHead className="w-10">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="stagger">
                  {result.rows.map((t) => (
                    <TableRow key={t.id} className={cn(t.status === "voided" && "opacity-60")}>
                      <TableCell className="whitespace-nowrap">{formatDate(t.date)}</TableCell>
                      <TableCell className="max-w-80">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-medium">{t.description}</span>
                          {t.status === "voided" && <StatusBadge tone="muted">Voided</StatusBadge>}
                        </span>
                        <span className="text-muted-foreground block truncate text-xs">
                          {t.transactionNumber} · {BANK_TRANSACTION_TYPE_LABELS[t.type]}
                          {t.reference && ` · ${t.reference}`}
                        </span>
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden max-w-72 truncate md:table-cell">
                        {t.type === "transfer"
                          ? `${t.accountName} → ${t.toAccountName}`
                          : `${t.accountName} · ${t.counterAccountName ?? ""}`}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-right font-medium whitespace-nowrap tabular-nums",
                          t.type === "deposit" && "text-emerald-700 dark:text-emerald-400",
                          t.status === "voided" && "line-through",
                        )}
                      >
                        {t.type === "withdrawal" ? "−" : t.type === "deposit" ? "+" : ""}
                        {formatINR(t.amountPaise)}
                      </TableCell>
                      <TableCell>
                        {canWrite && t.status === "posted" && (
                          <BankTransactionRowActions id={t.id} number={t.transactionNumber} amountPaise={t.amountPaise} />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </DataCard>
        </ListBody>
        {result.total > 0 && (
          <ListPagination page={result.page} pageCount={result.pageCount} pageSize={result.pageSize} total={result.total} noun="transactions" />
        )}
      </ListView>
    </section>
  );
}

export default function BankingPage(props: PageProps<"/accounts/banking">) {
  return (
    <>
      <PageHeader
        title="Bank & Cash Management"
        description="Bank accounts, cash in hand, transfers and reconciliation."
        actions={
          <Suspense fallback={null}>
            <HeaderActions />
          </Suspense>
        }
      >
        <BankingTabs active="accounts" />
      </PageHeader>
      <Suspense fallback={<CardsSkeleton />}>
        <Accounts />
      </Suspense>
      <Suspense fallback={<TableSkeleton columns={4} rows={5} />}>
        <Transactions searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
