"use client";

import { CalendarRange, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PERIOD_LABELS, shiftAnchor, type Period } from "@/lib/accounts/period";

/**
 * Period selector (day / week / month / quarter / financial year) with
 * previous / next buttons. State lives in the URL: ?period=&date=yyyy-MM-dd.
 */
export function PeriodFilter({
  period,
  anchor,
  label,
  periods = ["day", "week", "month", "quarter", "year"],
}: {
  period: Period;
  anchor: string;
  label: string;
  periods?: readonly Period[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  function navigate(next: { period?: Period; date?: string }) {
    const params = new URLSearchParams(searchParams.toString());
    if (next.period) params.set("period", next.period);
    if (next.date) params.set("date", next.date);
    startTransition(() => router.replace(`${pathname}?${params.toString()}`, { scroll: false }));
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <Select value={period} onValueChange={(value) => navigate({ period: value as Period })}>
        <SelectTrigger className="w-full sm:w-44" aria-label="Period">
          <CalendarRange className="size-4" aria-hidden="true" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {periods.map((p) => (
            <SelectItem key={p} value={p}>
              {PERIOD_LABELS[p]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="bg-card flex items-center gap-1 rounded-lg border p-1 shadow-xs">
        <Button variant="ghost" size="icon-sm" onClick={() => navigate({ date: shiftAnchor(period, anchor, -1) })} aria-label="Previous period">
          <ChevronLeft className="size-4" />
        </Button>
        <span className="min-w-40 flex-1 px-1 text-center text-sm font-medium" aria-live="polite">
          {pending ? <Loader2 className="mx-auto size-4 animate-spin" aria-label="Loading" /> : label}
        </span>
        <Button variant="ghost" size="icon-sm" onClick={() => navigate({ date: shiftAnchor(period, anchor, 1) })} aria-label="Next period">
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
