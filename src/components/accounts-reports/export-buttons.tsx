import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

const FORMATS = [
  { value: "csv", label: "CSV" },
  { value: "xlsx", label: "Excel" },
  { value: "pdf", label: "PDF" },
] as const;

/** CSV / Excel / PDF download links for an accounts report. */
export function ExportButtons({ report, params }: { report: string; params: Record<string, string | undefined> }) {
  const href = (format: string) => {
    const search = new URLSearchParams({ report, format });
    for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
    return `/api/accounts/reports/export?${search.toString()}`;
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Export">
      <Download className="text-muted-foreground size-4" aria-hidden="true" />
      {FORMATS.map((f) => (
        <Button key={f.value} asChild variant="outline" size="sm">
          <a href={href(f.value)} download>
            {f.label}
          </a>
        </Button>
      ))}
    </div>
  );
}
