import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BookOpenText, DatabaseZap, ListTree, Wallet } from "lucide-react";
import { AccessDenied } from "@/components/common/access-denied";
import { PageHeader } from "@/components/common/page-header";
import { AccountingSettingsForm } from "@/components/accounts-settings/accounting-settings-form";
import { HrSettingsForm } from "@/components/accounts-settings/hr-settings-form";
import { SettingsSection } from "@/components/accounts-settings/settings-section";
import { accountingSettingsToForm, hrSettingsToForm } from "@/components/accounts-settings/settings-values";
import { SyncCrmButton } from "@/components/banking/journal-actions";
import { DetailSkeleton } from "@/components/data-table/table-skeleton";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/current-user";
import { hasPermission } from "@/lib/permissions";
import { formatDateTime } from "@/lib/utils/date";
import { listMoneyAccounts } from "@/services/accounts/banking.service";
import { getAccountsSettings } from "@/services/accounts/settings.service";

export const metadata: Metadata = { title: "Accounts & HR settings" };

async function SettingsContent() {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:settings")) return <AccessDenied />;
  const [settings, accounts] = await Promise.all([getAccountsSettings(), listMoneyAccounts()]);
  const active = accounts.filter((a) => a.isActive);
  const option = (a: (typeof active)[number]) => ({ value: a.id, label: a.name });

  return (
    <div className="stagger grid gap-6 xl:grid-cols-[1fr_22rem]">
      <div className="flex min-w-0 flex-col gap-6">
        <HrSettingsForm initial={hrSettingsToForm(settings.hr)} canEdit />
      </div>
      <div className="flex flex-col gap-6">
        <AccountingSettingsForm
          initial={accountingSettingsToForm(settings.accounting)}
          bankOptions={active.filter((a) => a.type === "bank").map(option)}
          cashOptions={active.filter((a) => a.type === "cash").map(option)}
          canEdit
        />
        {hasPermission(user, "journals:write") && (
          <SettingsSection
            id="ledger-sync"
            icon={DatabaseZap}
            title="Existing CRM records"
            description="Invoices and payments recorded before Accounts was set up are not yet in the ledger. Post them once so reports include them."
          >
            <SyncCrmButton />
          </SettingsSection>
        )}
        <SettingsSection id="ledger-links" icon={BookOpenText} title="Ledger" description="Bank accounts, journal entries and the chart of accounts.">
          <div className="flex flex-col gap-2">
            {[
              { href: "/accounts/banking", label: "Bank & cash accounts", icon: Wallet },
              { href: "/accounts/banking/journals", label: "Journal entries", icon: BookOpenText },
              { href: "/accounts/banking/chart", label: "Chart of accounts", icon: ListTree },
            ].map((l) => (
              <Button key={l.href} asChild variant="outline" className="justify-start">
                <Link href={l.href}>
                  <l.icon className="size-4" aria-hidden="true" /> {l.label}
                </Link>
              </Button>
            ))}
          </div>
        </SettingsSection>
        {settings.updatedAt && <p className="text-muted-foreground text-xs">Last saved {formatDateTime(settings.updatedAt)}</p>}
      </div>
    </div>
  );
}

export default function AccountsSettingsPage() {
  return (
    <>
      <PageHeader
        title="Accounts & HR Settings"
        description="Working hours, attendance and overtime rules, leave quotas, holidays and accounting defaults. Payroll and attendance use these values."
      />
      <Suspense fallback={<DetailSkeleton />}>
        <SettingsContent />
      </Suspense>
    </>
  );
}
