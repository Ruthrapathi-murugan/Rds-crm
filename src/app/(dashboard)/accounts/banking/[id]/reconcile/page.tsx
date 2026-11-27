import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccessDenied } from "@/components/common/access-denied";
import { PageHeader } from "@/components/common/page-header";
import { ReconcileWorkspace } from "@/components/banking/reconcile-workspace";
import { DetailSkeleton } from "@/components/data-table/table-skeleton";
import { requireUser } from "@/lib/auth/current-user";
import { firstParam, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { formatDate, parseDateInputIST, toDateInputValue } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { getMoneyAccount, reconciliationData } from "@/services/accounts/banking.service";

export const metadata: Metadata = { title: "Bank reconciliation" };

async function Reconcile({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const account = await getMoneyAccount(id);
  if (!account) notFound();
  const today = toDateInputValue(new Date());
  const requested = firstParam(sp, "date");
  const dateKey = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= today ? requested : today;
  const data = await reconciliationData(account.id, parseDateInputIST(dateKey));

  return (
    <>
      <PageHeader
        back={{ href: `/accounts/banking/${account.id}`, label: account.name }}
        title={`Reconcile ${account.name}`}
        description={
          account.lastReconciledStatementDate
            ? `Last reconciled to ${formatDate(account.lastReconciledStatementDate)} at ${formatINR(account.lastReconciledBalancePaise ?? 0)}. Tick each transaction that appears on the bank statement.`
            : "Tick each transaction that appears on the bank statement until the difference is zero."
        }
      />
      <ReconcileWorkspace
        key={dateKey}
        accountId={account.id}
        accountName={account.name}
        statementDate={dateKey}
        clearedBalancePaise={data.clearedBalancePaise}
        lines={data.lines}
        canReconcile={hasPermission(user, "journals:write") && account.isActive}
      />
    </>
  );
}

export default function ReconcilePage(props: PageProps<"/accounts/banking/[id]/reconcile">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Reconcile params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
