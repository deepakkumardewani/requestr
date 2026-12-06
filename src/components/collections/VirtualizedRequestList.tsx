"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { type KeyboardEvent, useRef } from "react";
import {
  groupRequestsByMethod,
  type MethodGroupKey,
} from "@/lib/groupRequestsByMethod";
import type { RequestModel } from "@/types";
import { MethodGroupHeader } from "./MethodGroupHeader";
import { RequestItem } from "./RequestItem";

type VirtualizedRequestListProps = {
  requests: RequestModel[];
  activeRequestId: string | null;
  /** Interleave non-focusable method labels; arrows still walk every request row. */
  groupByMethod?: boolean;
};

type ListRow =
  | { kind: "request"; request: RequestModel }
  | { kind: "header"; key: string; method: MethodGroupKey; count: number };

function buildRows(
  requests: RequestModel[],
  groupByMethod: boolean,
): ListRow[] {
  if (!groupByMethod) {
    return requests.map((request) => ({ kind: "request", request }));
  }
  return groupRequestsByMethod(requests).flatMap((group) => [
    {
      kind: "header" as const,
      key: `header-${group.key}`,
      method: group.key,
      count: group.requests.length,
    },
    ...group.requests.map((request) => ({ kind: "request" as const, request })),
  ]);
}

// Measured from RequestItem: py-1.5 (12px) + text-sm line-height (~20px) = ~32px
const ITEM_HEIGHT = 32;
// MethodGroupHeader is a fixed h-7 row
export const METHOD_HEADER_HEIGHT = 28;
// Show at most this many items before enabling scroll within the accordion
const MAX_VISIBLE = 10;
const OVERSCAN = 5;
const ROW_SELECTOR = '[data-testid="request-item"]';

const ARROW_STEP: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

export function VirtualizedRequestList({
  requests,
  activeRequestId,
  groupByMethod = false,
}: VirtualizedRequestListProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const sizerRef = useRef<HTMLDivElement>(null);

  const rows = buildRows(requests, groupByMethod);
  const rowHeight = (row: ListRow) =>
    row.kind === "header" ? METHOD_HEADER_HEIGHT : ITEM_HEIGHT;

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => rowHeight(rows[index]),
    overscan: OVERSCAN,
  });

  const containerHeight = rows
    .slice(0, MAX_VISIBLE)
    .reduce((sum, row) => sum + rowHeight(row), 0);

  // Rows outside the window are unmounted, so arrow keys must scroll the
  // target row into existence before focusing it.
  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = ARROW_STEP[e.key];
    if (!step) return;
    const target = e.target as HTMLElement;
    // Keys bubbling from a row's descendants (rename input, menu triggers)
    // belong to them; moving focus would blur the input and commit the rename.
    if (!target.matches(ROW_SELECTOR)) return;
    const row = target.closest<HTMLElement>("[data-index]");
    if (!row || !parentRef.current?.contains(row)) return;
    e.preventDefault();
    // Skip labels: they are not focusable rows.
    let next = Number(row.dataset.index) + step;
    while (rows[next]?.kind === "header") next += step;
    if (next < 0 || next >= rows.length) return;
    virtualizer.scrollToIndex(next);
    requestAnimationFrame(() => {
      // Walk this list's own row wrappers: a descendant selector would also
      // match an ancestor (e.g. an accordion item) carrying its own data-index.
      const rowWrapper = Array.from(sizerRef.current?.children ?? []).find(
        (child) => (child as HTMLElement).dataset.index === String(next),
      );
      rowWrapper?.querySelector<HTMLElement>(ROW_SELECTOR)?.focus();
    });
  }

  return (
    <div
      ref={parentRef}
      style={{ height: containerHeight, overflowY: "auto" }}
      onKeyDown={handleKeyDown}
      data-testid="virtualized-request-list"
    >
      <div
        ref={sizerRef}
        style={{
          height: virtualizer.getTotalSize(),
          position: "relative",
        }}
      >
        {virtualizer.getVirtualItems().map((virtualItem) => {
          const row = rows[virtualItem.index];
          if (row.kind === "header") {
            return (
              <div
                key={row.key}
                data-index={virtualItem.index}
                style={{
                  position: "absolute",
                  top: virtualItem.start,
                  left: 0,
                  right: 0,
                }}
              >
                <MethodGroupHeader method={row.method} count={row.count} />
              </div>
            );
          }
          const req = row.request;
          return (
            <div
              key={req.id}
              data-index={virtualItem.index}
              style={{
                position: "absolute",
                top: virtualItem.start,
                left: 0,
                right: 0,
              }}
            >
              <RequestItem
                request={req}
                isActive={activeRequestId === req.id}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
