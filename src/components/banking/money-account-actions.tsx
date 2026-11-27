"use client";

import { Download, MoreHorizontal, Pencil, Power, Scale, Star } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { invalidateOptions } from "@/hooks/use-options";
import { api } from "@/lib/client/api";
import type { MoneyAccountFormInput } from "@/lib/validations/banking";
import { NewBankTransactionMenu } from "./bank-transaction-sheet";
import { MoneyAccountFormSheet } from "./money-account-form-sheet";

export function MoneyAccountActions({
  account,
  formValues,
  exportQuery,
  permissions,
}: {
  account: { id: string; name: string; isActive: boolean; isDefault: boolean; type: "bank" | "cash" };
  formValues: MoneyAccountFormInput;
  /** Current date-range query string, reused by the statement exports. */
  exportQuery: string;
  permissions: { write: boolean; reconcile: boolean };
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const exportHref = (format: string) => `/api/accounts/money-accounts/${account.id}/ledger?${exportQuery}&format=${format}`;

  return (
    <>
      {permissions.write && account.isActive && <NewBankTransactionMenu defaultAccount={account.id} />}
      {permissions.reconcile && account.isActive && (
        <Button asChild variant="outline">
          <Link href={`/accounts/banking/${account.id}/reconcile`}>
            <Scale className="size-4" aria-hidden="true" /> Reconcile
          </Link>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label="More actions">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>Download statement</DropdownMenuLabel>
          {(["pdf", "xlsx", "csv"] as const).map((format) => (
            <DropdownMenuItem key={format} asChild>
              <a href={exportHref(format)} download>
                <Download aria-hidden="true" /> {format === "xlsx" ? "Excel" : format.toUpperCase()}
              </a>
            </DropdownMenuItem>
          ))}
          {permissions.write && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setEditOpen(true)}>
                <Pencil aria-hidden="true" /> Edit details
              </DropdownMenuItem>
              {account.isActive && !account.isDefault && (
                <DropdownMenuItem
                  onSelect={async () => {
                    try {
                      await api(`/api/accounts/money-accounts/${account.id}/default`, { body: {} });
                      toast.success(`${account.name} is now the default ${account.type} account`);
                      router.refresh();
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : "Could not update the default account.");
                    }
                  }}
                >
                  <Star aria-hidden="true" /> Make default {account.type} account
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant={account.isActive ? "destructive" : "default"} onSelect={() => setStatusOpen(true)}>
                <Power aria-hidden="true" /> {account.isActive ? "Deactivate" : "Reactivate"}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <MoneyAccountFormSheet open={editOpen} onOpenChange={setEditOpen} accountId={account.id} initialValues={formValues} />
      <ConfirmDialog
        open={statusOpen}
        onOpenChange={setStatusOpen}
        title={account.isActive ? `Deactivate ${account.name}?` : `Reactivate ${account.name}?`}
        description={
          account.isActive
            ? "Only an account with a zero balance can be deactivated. It stays in reports and its history is kept."
            : "The account will be available again for receipts and payments."
        }
        confirmLabel={account.isActive ? "Deactivate" : "Reactivate"}
        destructive={account.isActive}
        onConfirm={async () => {
          await api(`/api/accounts/money-accounts/${account.id}/status`, { body: { active: !account.isActive } });
          invalidateOptions("/api/accounts/money-accounts");
          toast.success(account.isActive ? `${account.name} deactivated` : `${account.name} reactivated`);
          router.refresh();
        }}
      />
    </>
  );
}
