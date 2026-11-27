/**
 * Payroll formula (pure, integer paise, unit-tested):
 *
 *   fixed            = basic + allowances
 *   per-day rate     = fixed ÷ working days in the month
 *   attendance ded.  = per-day × (absent days + ½ × half days + days not employed)
 *   leave deduction  = per-day × unpaid leave days
 *   overtime pay     = (fixed ÷ (working days × full-day minutes)) × overtime minutes × OT rate
 *   gross earnings   = fixed + incentives + bonus + overtime − attendance ded. − leave ded.
 *   other deductions = structure deductions (PF, PT…) + one-off deductions, never more than gross
 *   advance recovery = min(scheduled recovery, what is left after other deductions)
 *   net salary       = gross − other deductions − advance recovery
 *
 * which is the spec's Net = Basic + Allowances + Bonus + Overtime − Deductions − Advances.
 */
import { mulDivRound, sumPaise } from "@/lib/utils/money";

export type SalaryComponent = { name: string; amountPaise: number };

export type PayrollInput = {
  basicPaise: number;
  allowances: readonly SalaryComponent[];
  /** Fixed monthly deductions from the salary structure. */
  structureDeductions: readonly SalaryComponent[];
  /** One-off deductions added to this payslip. */
  extraDeductions: readonly SalaryComponent[];
  incentivesPaise: number;
  bonusPaise: number;
  /** Advance recovery scheduled for this month (capped to what the salary can bear). */
  advanceRecoveryPaise: number;
  attendance: {
    workingDays: number;
    absentDays: number;
    halfDays: number;
    unpaidLeaveDays: number;
    notEmployedDays: number;
    overtimeMinutes: number;
  };
  rules: { fullDayMinutes: number; overtimeEnabled: boolean; overtimeRateBps: number };
};

export type PayrollResult = {
  basicPaise: number;
  allowancesPaise: number;
  fixedPaise: number;
  incentivesPaise: number;
  bonusPaise: number;
  overtimePaise: number;
  attendanceDeductionPaise: number;
  leaveDeductionPaise: number;
  grossEarningsPaise: number;
  otherDeductions: SalaryComponent[];
  otherDeductionsPaise: number;
  advanceRecoveryPaise: number;
  totalDeductionsPaise: number;
  netPaise: number;
  /** Notes when an amount had to be capped. */
  warnings: string[];
};

/** Keeps components in order until `cap` is reached; the last one may be partial. */
export function capComponents(items: readonly SalaryComponent[], cap: number): SalaryComponent[] {
  const out: SalaryComponent[] = [];
  let left = Math.max(0, cap);
  for (const item of items) {
    if (item.amountPaise <= 0) continue;
    if (left <= 0) break;
    const amount = Math.min(item.amountPaise, left);
    out.push({ name: item.name, amountPaise: amount });
    left -= amount;
  }
  return out;
}

const halfUnits = (days: number) => Math.round(days * 2);

export function calculatePayroll(input: PayrollInput): PayrollResult {
  const warnings: string[] = [];
  const allowancesPaise = sumPaise(input.allowances.map((a) => a.amountPaise));
  const fixed = input.basicPaise + allowancesPaise;
  const { workingDays } = input.attendance;

  let attendanceDeduction = 0;
  let leaveDeduction = 0;
  let overtime = 0;
  if (workingDays > 0 && fixed > 0) {
    const denominator = workingDays * 2; // half-day units
    const attendanceUnits =
      halfUnits(input.attendance.absentDays) + input.attendance.halfDays + halfUnits(input.attendance.notEmployedDays);
    attendanceDeduction = Math.min(fixed, mulDivRound(fixed, attendanceUnits, denominator));
    leaveDeduction = Math.min(fixed - attendanceDeduction, mulDivRound(fixed, halfUnits(input.attendance.unpaidLeaveDays), denominator));
    if (input.rules.overtimeEnabled && input.attendance.overtimeMinutes > 0 && input.rules.fullDayMinutes > 0) {
      overtime = mulDivRound(
        fixed,
        input.attendance.overtimeMinutes * input.rules.overtimeRateBps,
        workingDays * input.rules.fullDayMinutes * 10_000,
      );
    }
  }

  const gross = Math.max(0, fixed + input.incentivesPaise + input.bonusPaise + overtime - attendanceDeduction - leaveDeduction);
  const requestedOther = [...input.structureDeductions, ...input.extraDeductions].filter((d) => d.amountPaise > 0);
  const requestedOtherTotal = sumPaise(requestedOther.map((d) => d.amountPaise));
  const otherDeductions = capComponents(requestedOther, gross);
  const otherTotal = sumPaise(otherDeductions.map((d) => d.amountPaise));
  if (otherTotal < requestedOtherTotal) warnings.push("Deductions were limited to the gross earnings for this month.");

  const advance = Math.min(Math.max(0, input.advanceRecoveryPaise), gross - otherTotal);
  if (advance < input.advanceRecoveryPaise) warnings.push("Advance recovery was reduced because the salary for this month is too low.");

  const net = gross - otherTotal - advance;
  return {
    basicPaise: input.basicPaise,
    allowancesPaise,
    fixedPaise: fixed,
    incentivesPaise: input.incentivesPaise,
    bonusPaise: input.bonusPaise,
    overtimePaise: overtime,
    attendanceDeductionPaise: attendanceDeduction,
    leaveDeductionPaise: leaveDeduction,
    grossEarningsPaise: gross,
    otherDeductions,
    otherDeductionsPaise: otherTotal,
    advanceRecoveryPaise: advance,
    totalDeductionsPaise: attendanceDeduction + leaveDeduction + otherTotal + advance,
    netPaise: net,
    warnings,
  };
}
