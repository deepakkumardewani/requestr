import type { MethodGroupKey } from "@/lib/groupRequestsByMethod";

type MethodGroupHeaderProps = {
  method: MethodGroupKey;
  count: number;
};

/** Non-collapsible, non-focusable label in the style of the History day headers. */
export function MethodGroupHeader({ method, count }: MethodGroupHeaderProps) {
  return (
    <div
      role="heading"
      aria-level={4}
      data-testid="method-group-header"
      data-method-group={method}
      className="flex h-7 items-end px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70"
    >
      {method} · {count}
    </div>
  );
}
