import Link from "next/link";
import { BookOpenText, ListTree, Wallet, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type BankingSection = "accounts" | "journals" | "chart";

const ITEMS: { key: BankingSection; title: string; href: string; icon: LucideIcon }[] = [
  { key: "accounts", title: "Bank & cash", href: "/accounts/banking", icon: Wallet },
  { key: "journals", title: "Journal entries", href: "/accounts/banking/journals", icon: BookOpenText },
  { key: "chart", title: "Chart of accounts", href: "/accounts/banking/chart", icon: ListTree },
];

/** Sub-navigation for Bank & Cash, journals and the chart of accounts. */
export function BankingTabs({ active }: { active: BankingSection }) {
  return (
    <nav aria-label="Bank and ledger sections" className="animate-fade-up -mx-1 overflow-x-auto px-1">
      <ul className="bg-muted/60 inline-flex min-w-max items-center gap-1 rounded-lg p-1">
        {ITEMS.map((item) => {
          const current = item.key === active;
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
                  "focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px]",
                  current ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-background/60",
                )}
              >
                <item.icon className="size-4" aria-hidden="true" />
                {item.title}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
