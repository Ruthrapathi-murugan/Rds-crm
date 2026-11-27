"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronDown, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, MoneyField, SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FieldGroup } from "@/components/ui/field";
import { invalidateOptions, useOptions } from "@/hooks/use-options";
import { api, handleFormError } from "@/lib/client/api";
import { optionsOf, PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type BankTransactionType } from "@/lib/constants";
import { toDateInputValue } from "@/lib/utils/date";
import { bankTransactionFormSchema, type BankTransactionFormInput } from "@/lib/validations/banking";

const COPY: Record<BankTransactionType, { title: string; description: string; counter: string; counterHelp: string; submit: string }> = {
  deposit: {
    title: "Record a deposit",
    description: "Money put into a bank or cash account that is not a customer payment, income, funding or loan (those have their own screens).",
    counter: "Source of the money",
    counterHelp: "e.g. Owner's Capital for cash the owner brought in.",
    submit: "Record deposit",
  },
  withdrawal: {
    title: "Record a withdrawal",
    description: "Money taken out that is not an expense, salary or loan payment — for example owner drawings or bank charges.",
    counter: "What the money was used for",
    counterHelp: "e.g. Owner's Drawings, Bank Charges.",
    submit: "Record withdrawal",
  },
  transfer: {
    title: "Transfer between accounts",
    description: "Move money between your own bank and cash accounts, e.g. a cash deposit into the bank.",
    counter: "",
    counterHelp: "",
    submit: "Record transfer",
  },
};

export function BankTransactionSheet({
  open,
  onOpenChange,
  type,
  defaultAccount,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  type: BankTransactionType;
  defaultAccount?: string;
}) {
  const router = useRouter();
  const { options: accounts } = useOptions(open ? "/api/accounts/money-accounts/options" : null);
  const { options: counters } = useOptions(open && type !== "transfer" ? `/api/accounts/ledger-accounts/options?for=${type}` : null);
  const blank = (): BankTransactionFormInput => ({
    type,
    account: defaultAccount ?? "",
    toAccount: "",
    counterAccount: "",
    amount: "",
    date: toDateInputValue(new Date()),
    method: type === "transfer" ? "bank_transfer" : "",
    reference: "",
    description: "",
  });
  const form = useForm<BankTransactionFormInput>({
    resolver: zodResolver(bankTransactionFormSchema, undefined, { raw: true }),
    defaultValues: blank(),
  });

  useEffect(() => {
    if (open) form.reset(blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open, type]);

  const copy = COPY[type];
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const result = await api<{ transactionNumber: string }>("/api/accounts/bank-transactions", { body: values });
      toast.success(`${result.transactionNumber} recorded`);
      invalidateOptions("/api/accounts/money-accounts");
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      description={copy.description}
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel={copy.submit}
    >
      <FieldGroup>
        <ComboboxField
          control={form.control}
          name="account"
          label={type === "deposit" ? "Into account" : "From account"}
          options={accounts}
          placeholder="Choose an account"
          required
          clearable={false}
        />
        {type === "transfer" ? (
          <ComboboxField control={form.control} name="toAccount" label="To account" options={accounts} placeholder="Choose an account" required clearable={false} />
        ) : (
          <ComboboxField
            control={form.control}
            name="counterAccount"
            label={copy.counter}
            description={copy.counterHelp}
            options={counters}
            placeholder="Choose a ledger account"
            searchPlaceholder="Search accounts…"
            required
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField control={form.control} name="amount" label="Amount" required />
          <DateField control={form.control} name="date" label="Date" required max={toDateInputValue(new Date())} />
          <SelectField control={form.control} name="method" label="Method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} noneLabel="Not specified" />
          <TextField control={form.control} name="reference" label="Reference" placeholder="UTR / cheque no." />
        </div>
        <TextareaField control={form.control} name="description" label="Description" required rows={2} maxLength={500} />
      </FieldGroup>
    </FormSheet>
  );
}

/** "New transaction" menu: deposit, withdrawal or transfer. */
export function NewBankTransactionMenu({ defaultAccount, variant = "default" }: { defaultAccount?: string; variant?: "default" | "outline" }) {
  const [type, setType] = useState<BankTransactionType | null>(null);
  const [lastType, setLastType] = useState<BankTransactionType>("deposit");
  const choose = (t: BankTransactionType) => {
    setLastType(t);
    setType(t);
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant={variant}>
            <Plus className="size-4" aria-hidden="true" /> New transaction <ChevronDown className="size-4 opacity-70" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => choose("deposit")}>
            <ArrowDownLeft aria-hidden="true" /> Deposit
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => choose("withdrawal")}>
            <ArrowUpRight aria-hidden="true" /> Withdrawal
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => choose("transfer")}>
            <ArrowLeftRight aria-hidden="true" /> Transfer between accounts
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <BankTransactionSheet open={type !== null} onOpenChange={(o) => !o && setType(null)} type={type ?? lastType} defaultAccount={defaultAccount} />
    </>
  );
}
