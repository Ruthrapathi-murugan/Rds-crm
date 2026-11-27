"use client";

import { Loader2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Option } from "@/types";

function useUrlParam(param: string) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const set = (value: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (value) next.set(param, value);
    else next.delete(param);
    next.delete("page");
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  };
  return { set, pending };
}

/** Select bound to a URL parameter (e.g. `?employee=`). */
export function UrlSelect({
  param,
  value,
  options,
  label,
  placeholder,
  className,
}: {
  param: string;
  value: string;
  options: Option[];
  label: string;
  placeholder?: string;
  className?: string;
}) {
  const { set, pending } = useUrlParam(param);
  return (
    <div className="flex items-center gap-2">
      <Select value={value || undefined} onValueChange={(v) => set(v)}>
        <SelectTrigger className={className ?? "w-full sm:w-64"} aria-label={label}>
          <SelectValue placeholder={placeholder ?? label} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {pending && <Loader2 className="text-muted-foreground size-4 animate-spin" aria-label="Loading" />}
    </div>
  );
}

/** Date input bound to a URL parameter (`?date=yyyy-MM-dd`). */
export function UrlDateInput({ param, value, max, label }: { param: string; value: string; max?: string; label: string }) {
  const { set, pending } = useUrlParam(param);
  return (
    <div className="flex items-center gap-2">
      <Input
        type="date"
        value={value}
        max={max}
        aria-label={label}
        className="w-auto tabular-nums"
        onChange={(e) => e.target.value && set(e.target.value)}
      />
      {pending && <Loader2 className="text-muted-foreground size-4 animate-spin" aria-label="Loading" />}
    </div>
  );
}
