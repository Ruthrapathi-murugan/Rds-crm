import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Lock } from "lucide-react";
import { AccessDenied } from "@/components/common/access-denied";
import { PageHeader } from "@/components/common/page-header";
import { StatusBadge } from "@/components/common/status-badge";
import { BankingTabs } from "@/components/banking/banking-tabs";
import { LedgerAccountRowActions, NewLedgerAccountButton } from "@/components/banking/ledger-account-sheet";
import { DataCard } from "@/components/data-table/data-card";
import { TableSkeleton } from "@/components/data-table/table-skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { LEDGER_ACCOUNT_TYPE_LABELS, LEDGER_ACCOUNT_TYPES } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { formatINR } from "@/lib/utils/money";
import { listLedgerAccounts } from "@/services/accounts/journal.service";

export const metadata: Metadata = { title: "Chart of accounts" };

async function HeaderActions() {
  const user = await requireUser();
  return hasPermission(user, "journals:write") ? <NewLedgerAccountButton /> : null;
}

async function Chart() {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const accounts = await listLedgerAccounts();
  const canWrite = hasPermission(user, "journals:write");
  const totalDebits = accounts.reduce((t, a) => t + a.debitPaise, 0);
  const totalCredits = accounts.reduce((t, a) => t + a.creditPaise, 0);

  return (
    <div className="stagger flex flex-col gap-6">
      {LEDGER_ACCOUNT_TYPES.map((type) => {
        const rows = accounts.filter((a) => a.type === type);
        const total = rows.reduce((t, a) => t + a.balancePaise, 0);
        return (
          <section key={type} aria-labelledby={`chart-${type}`} className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id={`chart-${type}`} className="text-base font-semibold tracking-tight">
                {LEDGER_ACCOUNT_TYPE_LABELS[type]} accounts
              </h2>
              <span className="text-muted-foreground text-sm tabular-nums">{formatINR(total)}</span>
            </div>
            <DataCard>
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead className="w-24">Code</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Debits</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Credits</TableHead>
                    <TableHead className="text-right">Balance</TableHead>
                    <TableHead className="w-10">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((a) => (
                    <TableRow key={a.id} className={cn(!a.isActive && "opacity-60")}>
                      <TableCell className="font-mono text-xs">{a.code}</TableCell>
                      <TableCell className="max-w-96">
                        <span className="flex items-center gap-2">
                          {a.financialAccountId ? (
                            <Link href={`/accounts/banking/${a.financialAccountId}`} className="hover:text-primary truncate font-medium">
                              {a.name}
                            </Link>
                          ) : (
                            <span className="truncate font-medium">{a.name}</span>
                          )}
                          {a.isSystem && <Lock className="text-muted-foreground size-3.5 shrink-0" aria-label="System account" />}
                          {!a.isActive && <StatusBadge tone="muted">Inactive</StatusBadge>}
                        </span>
                        {a.description && <span className="text-muted-foreground block truncate text-xs">{a.description}</span>}
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden text-right tabular-nums md:table-cell">{formatINR(a.debitPaise)}</TableCell>
                      <TableCell className="text-muted-foreground hidden text-right tabular-nums md:table-cell">{formatINR(a.creditPaise)}</TableCell>
                      <TableCell className={cn("text-right font-medium whitespace-nowrap tabular-nums", a.balancePaise < 0 && "text-destructive")}>
                        {formatINR(a.balancePaise)}
                      </TableCell>
                      <TableCell>
                        {canWrite && !a.isSystem && (
                          <LedgerAccountRowActions
                            account={{ id: a.id, code: a.code, name: a.name, type: a.type, description: a.description, isActive: a.isActive }}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </DataCard>
          </section>
        );
      })}
      <DataCard>
        <Table>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">All accounts</TableCell>
              <TableCell className="text-right tabular-nums">Debits {formatINR(totalDebits)}</TableCell>
              <TableCell className="text-right tabular-nums">Credits {formatINR(totalCredits)}</TableCell>
              <TableCell className={cn("text-right font-semibold", totalDebits === totalCredits ? "text-emerald-700 dark:text-emerald-400" : "text-destructive")}>
                {totalDebits === totalCredits ? "Ledger balances" : "Out of balance"}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </DataCard>
    </div>
  );
}

export default function ChartOfAccountsPage() {
  return (
    <>
      <PageHeader
        title="Chart of accounts"
        description="Balances are shown in each account's normal direction. System accounts (locked) are used by automatic postings."
        actions={
          <Suspense fallback={null}>
            <HeaderActions />
          </Suspense>
        }
      >
        <BankingTabs active="chart" />
      </PageHeader>
      <Suspense fallback={<TableSkeleton columns={5} />}>
        <Chart />
      </Suspense>
    </>
  );
}
