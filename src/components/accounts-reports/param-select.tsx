"use client";

import { Loader2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";

/** A select bound to one URL parameter (e.g. the general-ledger account). */
export function ParamSelect({
  param,
  value,
  placeholder,
  label,
  groups,
  className = "w-full sm:w-80",
}: {
  param: string;
  value: string;
  placeholder: string;
  label: string;
  groups: { label: string; options: { value: string; label: string }[] }[];
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex items-center gap-2">
      <Select
        value={value || undefined}
        onValueChange={(next) => {
          const params = new URLSearchParams(searchParams.toString());
          params.set(param, next);
          startTransition(() => router.replace(`${pathname}?${params.toString()}`, { scroll: false }));
        }}
      >
        <SelectTrigger className={className} aria-label={label}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {groups
            .filter((g) => g.options.length)
            .map((g) => (
              <SelectGroup key={g.label}>
                <SelectLabel>{g.label}</SelectLabel>
                {g.options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
        </SelectContent>
      </Select>
      {pending && <Loader2 className="text-muted-foreground size-4 animate-spin" aria-label="Loading" />}
    </div>
  );
}
