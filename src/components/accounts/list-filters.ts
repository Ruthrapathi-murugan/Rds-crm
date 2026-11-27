/**
 * Query-string parsing shared by the income, expense, funding and loan list
 * pages and their export routes, so a download always matches the screen.
 */
import {
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  FUNDING_STATUSES,
  FUNDING_TYPES,
  INCOME_CATEGORIES,
  INCOME_STATUSES,
  LOAN_STATUSES,
} from "@/lib/constants";
import { enumParam, firstParam, type SearchParamsRecord } from "@/lib/list-params";
import { endOfDayIST, parseDateInputIST } from "@/lib/utils/date";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `?from=yyyy-MM-dd&to=yyyy-MM-dd` (IST calendar days, inclusive). Invalid values are ignored. */
export function parseDateRange(sp: SearchParamsRecord) {
  const fromInput = firstParam(sp, "from") ?? "";
  const toInput = firstParam(sp, "to") ?? "";
  const from = DAY.test(fromInput) ? parseDateInputIST(fromInput) : null;
  const to = DAY.test(toInput) ? endOfDayIST(parseDateInputIST(toInput)) : null;
  return { from, to, fromInput: from ? fromInput : "", toInput: to ? toInput : "" };
}

export function incomeFilters(sp: SearchParamsRecord) {
  const { from, to } = parseDateRange(sp);
  return {
    from,
    to,
    category: enumParam(sp, "category", INCOME_CATEGORIES),
    status: enumParam(sp, "status", INCOME_STATUSES),
    customer: firstParam(sp, "customer"),
  };
}

export function expenseFilters(sp: SearchParamsRecord) {
  const { from, to } = parseDateRange(sp);
  return {
    from,
    to,
    category: enumParam(sp, "category", EXPENSE_CATEGORIES),
    status: enumParam(sp, "status", EXPENSE_STATUSES),
    vendor: firstParam(sp, "vendor")?.slice(0, 200),
  };
}

export function fundingFilters(sp: SearchParamsRecord) {
  const { from, to } = parseDateRange(sp);
  return { from, to, type: enumParam(sp, "type", FUNDING_TYPES), status: enumParam(sp, "status", FUNDING_STATUSES) };
}

export function loanFilters(sp: SearchParamsRecord) {
  return { status: enumParam(sp, "status", LOAN_STATUSES) };
}

export function periodLabel(range: { fromInput: string; toInput: string }) {
  if (range.fromInput && range.toInput) return `${range.fromInput} to ${range.toInput}`;
  if (range.fromInput) return `From ${range.fromInput}`;
  if (range.toInput) return `Up to ${range.toInput}`;
  return "All dates";
}
