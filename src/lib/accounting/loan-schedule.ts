/**
 * Loan repayment schedules in integer paise.
 *
 * - Reducing balance: standard EMI = P·r·(1+r)^n / ((1+r)^n − 1), rounded to
 *   the paisa; each month's interest = opening balance × annual rate ÷ 12,
 *   rounded half-up; principal = EMI − interest. The last instalment repays
 *   whatever principal is left, so the principal column always sums exactly
 *   to the loan amount.
 * - Flat: interest = P × annual rate × months ÷ 12, spread evenly; principal
 *   spread evenly; remainders go to the last instalment.
 */
import type { InterestMethod } from "@/lib/constants";
import { daysInMonth, shiftMonth } from "@/lib/hr/calendar";
import { parseDateInputIST } from "@/lib/utils/date";
import { mulDivRound } from "@/lib/utils/money";

export type LoanScheduleRow = {
  installment: number;
  dueDate: Date;
  /** IST calendar date "yyyy-MM-dd". */
  dueKey: string;
  openingPaise: number;
  principalPaise: number;
  interestPaise: number;
  emiPaise: number;
  closingPaise: number;
};

export type LoanScheduleInput = {
  principalPaise: number;
  /** Annual rate in basis points (12% = 1200). */
  annualRateBps: number;
  tenureMonths: number;
  method: InterestMethod;
  /** First EMI date, "yyyy-MM-dd". Later EMIs fall on the same day of each month (or the month's last day). */
  firstEmiKey: string;
};

export type LoanSchedule = { emiPaise: number; totalInterestPaise: number; rows: LoanScheduleRow[] };

/** "yyyy-MM-dd" + n months, clamping the day to the target month's length. */
export function addMonthsToKey(dayKey: string, months: number): string {
  const month = shiftMonth(dayKey.slice(0, 7), months);
  const day = Math.min(Number(dayKey.slice(8, 10)), daysInMonth(month));
  return `${month}-${String(day).padStart(2, "0")}`;
}

/** Reducing-balance EMI, rounded to the paisa. */
export function reducingBalanceEmi(principalPaise: number, annualRateBps: number, tenureMonths: number): number {
  if (annualRateBps === 0) return Math.ceil(principalPaise / tenureMonths);
  const r = annualRateBps / 10_000 / 12;
  const factor = Math.pow(1 + r, tenureMonths);
  return Math.round((principalPaise * r * factor) / (factor - 1));
}

export function buildLoanSchedule(input: LoanScheduleInput): LoanSchedule {
  const { principalPaise, annualRateBps, tenureMonths } = input;
  if (!Number.isSafeInteger(principalPaise) || principalPaise <= 0) throw new RangeError("Principal must be a positive whole number of paise");
  if (!Number.isInteger(tenureMonths) || tenureMonths < 1 || tenureMonths > 600) throw new RangeError("Tenure must be 1–600 months");
  if (!Number.isInteger(annualRateBps) || annualRateBps < 0 || annualRateBps > 10_000) throw new RangeError("Rate must be 0–100%");

  const rows: LoanScheduleRow[] = [];
  let opening = principalPaise;

  if (input.method === "flat") {
    const totalInterest = mulDivRound(principalPaise, annualRateBps * tenureMonths, 120_000);
    const principalEach = Math.floor(principalPaise / tenureMonths);
    const interestEach = Math.floor(totalInterest / tenureMonths);
    for (let i = 1; i <= tenureMonths; i++) {
      const last = i === tenureMonths;
      const principal = last ? opening : principalEach;
      const interest = last ? totalInterest - interestEach * (tenureMonths - 1) : interestEach;
      const dueKey = addMonthsToKey(input.firstEmiKey, i - 1);
      rows.push({
        installment: i,
        dueKey,
        dueDate: parseDateInputIST(dueKey),
        openingPaise: opening,
        principalPaise: principal,
        interestPaise: interest,
        emiPaise: principal + interest,
        closingPaise: opening - principal,
      });
      opening -= principal;
    }
    return { emiPaise: rows[0].emiPaise, totalInterestPaise: totalInterest, rows };
  }

  const emi = reducingBalanceEmi(principalPaise, annualRateBps, tenureMonths);
  let totalInterest = 0;
  for (let i = 1; i <= tenureMonths; i++) {
    const interest = mulDivRound(opening, annualRateBps, 120_000);
    const last = i === tenureMonths;
    const principal = last ? opening : Math.min(opening, Math.max(0, emi - interest));
    const dueKey = addMonthsToKey(input.firstEmiKey, i - 1);
    rows.push({
      installment: i,
      dueKey,
      dueDate: parseDateInputIST(dueKey),
      openingPaise: opening,
      principalPaise: principal,
      interestPaise: interest,
      emiPaise: principal + interest,
      closingPaise: opening - principal,
    });
    totalInterest += interest;
    opening -= principal;
  }
  return { emiPaise: emi, totalInterestPaise: totalInterest, rows };
}
