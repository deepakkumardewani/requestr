"use client";

import {
  ChevronDownIcon,
  FileTextIcon,
  FolderIcon,
  LayersIcon,
  type LucideIcon,
  SquareArrowOutUpRightIcon,
  Undo2Icon,
  WorkflowIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  type ChangesSummary as ChangesSummaryModel,
  formatHeadline,
  type SummaryKind,
  type SummaryRow,
  sharedOp,
} from "@/lib/relay/changesSummary";
import { RELAY_COARSE_TOUCH_CLASS } from "@/lib/relay/constants";
import type { OpenTarget } from "@/lib/relay/openEntity";

const KIND_ICONS: Record<SummaryKind, LucideIcon> = {
  request: FileTextIcon,
  chain: WorkflowIcon,
  collection: FolderIcon,
  environment: LayersIcon,
  item: FileTextIcon,
};

/** Rows shown before the "Show N more" disclosure. */
export const SUMMARY_ROW_CAP = 5;

type ChangesSummaryProps = {
  summary: ChangesSummaryModel;
  onOpen: (target: OpenTarget) => void;
  /** The turn-level action (Undo all), shown beside the headline. */
  action?: React.ReactNode;
  /** Undoes one row's change; rows without it (or already undone) show no Undo. */
  onUndoRow?: (changeId: string) => void;
  /** The change whose undo is running, so its button is disabled. */
  pendingChangeId?: string | null;
};

type SummaryRowItemProps = {
  row: SummaryRow;
  /** The verb to show before the name; null when every row shares it (the headline says it). */
  verb: string | null;
  onOpen: (target: OpenTarget) => void;
  onUndo?: (changeId: string) => void;
  pending: boolean;
  /** Rows revealed by the disclosure fade in; reduced motion skips it. */
  entering: boolean;
};

function SummaryRowItem({
  row,
  verb,
  onOpen,
  onUndo,
  pending,
  entering,
}: SummaryRowItemProps) {
  const t = useTranslations("relay.changes");
  const Icon = KIND_ICONS[row.kind];
  const open = row.open;
  const shown = row.name ?? row.label;
  const openLabel = t(
    open?.target.kind === "settings" ? "openSettings" : "open",
  );
  const canUndo = onUndo && !row.undone && row.undoable !== false;
  return (
    <li
      data-testid="relay-changes-row"
      data-op={row.op}
      className={`flex min-h-8 items-center gap-2 py-0.5 ${entering ? "animate-in fade-in slide-in-from-top-1 duration-200 motion-reduce:animate-none" : ""}`}
    >
      <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span
        className={`min-w-0 flex-1 truncate ${row.undone ? "text-muted-foreground line-through" : ""}`}
        title={shown}
      >
        {verb && row.name ? (
          <span className="mr-1 text-muted-foreground">{verb}</span>
        ) : null}
        {shown}
      </span>
      {canUndo ? (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={pending}
          aria-label={t(pending ? "undoing" : "undo")}
          title={t(pending ? "undoing" : "undo")}
          className={RELAY_COARSE_TOUCH_CLASS}
          onClick={() => onUndo(row.changeId)}
        >
          <Undo2Icon aria-hidden />
        </Button>
      ) : null}
      {open ? (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={openLabel}
          title={openLabel}
          className={RELAY_COARSE_TOUCH_CLASS}
          onClick={() => onOpen(open.target)}
        >
          <SquareArrowOutUpRightIcon aria-hidden />
        </Button>
      ) : null}
    </li>
  );
}

/** The compact "what this reply changed" list shown after the answer (CONV-05). */
export function ChangesSummary({
  summary,
  onOpen,
  action,
  onUndoRow,
  pendingChangeId = null,
}: ChangesSummaryProps) {
  const t = useTranslations("relay.changes");
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  if (summary.rows.length === 0) return null;
  const op = sharedOp(summary.rows);
  const hidden = Math.max(0, summary.rows.length - SUMMARY_ROW_CAP);
  const rows = expanded ? summary.rows : summary.rows.slice(0, SUMMARY_ROW_CAP);
  return (
    <section
      data-testid="relay-changes-summary"
      aria-label={t("summaryLabel")}
      className="my-1.5 min-w-0 rounded-md border bg-card px-2 py-1.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <p
          data-testid="relay-changes-headline"
          className="min-w-0 flex-1 font-medium tabular-nums"
        >
          {formatHeadline(summary.groups, (key, values) => t(key, values))}
        </p>
        {action}
      </div>
      <ul
        id={listId}
        className="mt-1 divide-y divide-border/60 border-t border-border/60"
      >
        {rows.map((row, index) => (
          <SummaryRowItem
            key={`${row.changeId}-${index}`}
            row={row}
            verb={op ? null : t(`summary.rowVerb.${row.op}`)}
            onOpen={onOpen}
            onUndo={onUndoRow}
            pending={pendingChangeId === row.changeId}
            entering={index >= SUMMARY_ROW_CAP}
          />
        ))}
      </ul>
      {hidden > 0 ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-expanded={expanded}
          aria-controls={listId}
          data-testid="relay-changes-toggle"
          className={`mt-1 w-full justify-center text-muted-foreground ${RELAY_COARSE_TOUCH_CLASS}`}
          onClick={() => setExpanded((current) => !current)}
        >
          <ChevronDownIcon
            aria-hidden
            className={`transition-transform duration-200 motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
          />
          {expanded ? t("showLess") : t("showMore", { count: hidden })}
        </Button>
      ) : null}
    </section>
  );
}
