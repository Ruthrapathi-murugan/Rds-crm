import { cn } from "@/lib/utils";

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

/** Employee photo (served through the access-checked file route) or initials. */
export function EmployeeAvatar({ name, photoId, className }: { name: string; photoId: string | null; className?: string }) {
  return (
    <span
      className={cn(
        "bg-primary/10 text-primary relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-semibold",
        className,
      )}
    >
      {photoId ? (
        // eslint-disable-next-line @next/next/no-img-element -- private, permission-checked file route
        <img src={`/api/files/${photoId}?inline=1`} alt="" className="size-full object-cover" loading="lazy" />
      ) : (
        <span aria-hidden="true">{initialsOf(name)}</span>
      )}
    </span>
  );
}
