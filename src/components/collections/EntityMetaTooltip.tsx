"use client";

import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { useFormatter, useTranslations } from "next-intl";
import { cloneElement, type ReactElement, type ReactNode } from "react";
import { Tooltip, TooltipContent } from "@/components/ui/tooltip";
import {
  ABSOLUTE_DATE_TIME_FORMAT,
  isValidTimestamp,
} from "@/lib/formatEntityDate";

type EntityMetaTooltipProps = {
  createdAt?: number;
  updatedAt?: number;
  /** Keeps the tooltip shut while a menu, rename input or popover owns the row. */
  suppressed?: boolean;
  /** The row element; the tooltip composes onto it so hover, focus and click still reach it. */
  render: ReactElement<{ children?: ReactNode }>;
  children: ReactNode;
};

/**
 * Hover/focus tooltip with the created and updated dates of a collection or
 * request. Rows without a valid timestamp render untouched (no tooltip).
 */
export function EntityMetaTooltip({
  createdAt,
  updatedAt,
  suppressed = false,
  render,
  children,
}: EntityMetaTooltipProps) {
  const t = useTranslations("common");
  const format = useFormatter();
  const now = Date.now();

  const created = isValidTimestamp(createdAt, now) ? createdAt : null;
  const updated =
    isValidTimestamp(updatedAt, now) && updatedAt !== created
      ? updatedAt
      : null;

  if (created === null && updated === null) {
    return cloneElement(render, undefined, children);
  }

  return (
    // Not hoverable and click-through: the popup sits over the next row, so it must close as soon as the pointer leaves this row and never swallow a click meant for the row below.
    <Tooltip disabled={suppressed} disableHoverablePopup>
      {/* Base UI trigger, not the ui wrapper: the wrapper stamps data-slot="tooltip-trigger" over the row's own slot. */}
      <TooltipPrimitive.Trigger render={render}>
        {children}
      </TooltipPrimitive.Trigger>
      <TooltipContent
        side="bottom"
        align="start"
        positionerClassName="pointer-events-none"
        className="pointer-events-none flex-col items-start gap-0.5 tabular-nums"
      >
        {created !== null && (
          <span>
            {t("entityCreated", {
              date: format.dateTime(created, ABSOLUTE_DATE_TIME_FORMAT),
            })}
          </span>
        )}
        {updated !== null && (
          <span>
            {t("entityUpdated", {
              date: format.dateTime(updated, ABSOLUTE_DATE_TIME_FORMAT),
            })}
          </span>
        )}
      </TooltipContent>
    </Tooltip>
  );
}
