import Link from "next/link";
import { cn } from "@/lib/utils";

/** Link-based section switcher (server-rendered; the view lives in the URL). */
export function ViewTabs({ items, active, label }: { items: { value: string; label: string; href: string }[]; active: string; label: string }) {
  if (items.length < 2) return null;
  return (
    <nav aria-label={label} className="animate-fade-up -mx-1 overflow-x-auto px-1">
      <ul className="bg-muted/60 inline-flex min-w-max items-center gap-1 rounded-lg p-1">
        {items.map((item) => {
          const current = item.value === active;
          return (
            <li key={item.value}>
              <Link
                href={item.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex items-center rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
                  "focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px]",
                  current ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-background/60",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
