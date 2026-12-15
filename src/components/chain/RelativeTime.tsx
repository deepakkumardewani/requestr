"use client";

import { useFormatter } from "next-intl";
import { memo } from "react";
import { useRelativeNowValue } from "@/components/chain/RelativeNowProvider";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ABSOLUTE_DATE_TIME_FORMAT } from "@/lib/formatEntityDate";

type RelativeTimeProps = {
  /** Epoch milliseconds. */
  timestamp: number;
  /**
   * Explicit tick from `useRelativeNow`. Omit to read the tick from the
   * nearest `RelativeNowProvider`, so a memoized parent (e.g. a row) never
   * re-renders on time changes.
   */
  now?: number;
  className?: string;
  /** Makes the trigger tabbable so the exact-date tooltip opens on keyboard focus. */
  focusable?: boolean;
  /** Tooltip placement; defaults to the shared tooltip default. */
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
};

type RelativeTimeViewProps = RelativeTimeProps & { now: number };

function RelativeTimeView({
  timestamp,
  now,
  className,
  focusable,
  side,
  align,
}: RelativeTimeViewProps) {
  const format = useFormatter();
  if (!Number.isFinite(timestamp)) return null;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <time
            dateTime={new Date(timestamp).toISOString()}
            className={className}
            tabIndex={focusable ? 0 : undefined}
          />
        }
      >
        {format.relativeTime(timestamp, now)}
      </TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {format.dateTime(timestamp, ABSOLUTE_DATE_TIME_FORMAT)}
      </TooltipContent>
    </Tooltip>
  );
}

function ContextRelativeTime(props: RelativeTimeProps) {
  const now = useRelativeNowValue();
  return <RelativeTimeView {...props} now={now} />;
}

function RelativeTimeInner({ now, ...rest }: RelativeTimeProps) {
  if (now === undefined) return <ContextRelativeTime {...rest} />;
  return <RelativeTimeView {...rest} now={now} />;
}

export const RelativeTime = memo(RelativeTimeInner);
