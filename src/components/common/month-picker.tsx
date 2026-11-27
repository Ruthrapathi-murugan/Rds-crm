"use client";

import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { formatMonthKey, shiftMonth } from "@/lib/hr/calendar";

/**
 * Previous / next month switcher bound to a URL parameter (default `?month=yyyy-MM`).
 * `max` stops navigation past a month (e.g. the current one).
 */
export function MonthPicker({ month, param = "month", max }: { month: string; param?: string; max?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  function go(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set(param, next);
    params.delete("page");
    startTransition(() => router.replace(`${pathname}?${params.toString()}`, { scroll: false }));
  }

  const next = shiftMonth(month, 1);
  return (
    <div className="bg-card flex items-center gap-1 rounded-lg border p-1 shadow-xs">
      <Button variant="ghost" size="icon-sm" onClick={() => go(shiftMonth(month, -1))} aria-label="Previous month">
        <ChevronLeft className="size-4" />
      </Button>
      <span className="min-w-36 text-center text-sm font-medium tabular-nums" aria-live="polite">
        {pending ? <Loader2 className="mx-auto size-4 animate-spin" aria-label="Loading" /> : formatMonthKey(month)}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={() => go(next)}
        disabled={Boolean(max && next > max)}
        aria-label="Next month"
      >
        <ChevronRight className="size-4" />
      </Button>
    </div>
  );
}
