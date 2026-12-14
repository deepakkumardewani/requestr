import { cn } from "@/lib/utils";

type StatusBadgeProps = React.HTMLAttributes<HTMLSpanElement> & {
  status: number;
};

export function getStatusClasses(status: number): string {
  if (status >= 200 && status < 300)
    return "bg-success-subtle text-success-foreground";
  if (status >= 300 && status < 400)
    return "bg-info-subtle text-info-foreground";
  if (status >= 400 && status < 500)
    return "bg-warning-subtle text-warning-foreground";
  if (status >= 500) return "bg-danger-subtle text-danger-foreground";
  return "bg-muted text-muted-foreground";
}

export function StatusBadge({ status, className, ...props }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-2 py-0.5 font-mono text-xs font-semibold",
        getStatusClasses(status),
        className,
      )}
      {...props}
    >
      {status}
    </span>
  );
}
