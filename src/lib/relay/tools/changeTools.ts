import {
  type ChangeView,
  latestPriorTurn,
  type UndoBlockReason,
  WRITE_UNAVAILABLE,
  type WriteContext,
} from "../changeLog";
import type { ToolImpl, ToolOutcome } from "./registry";

/**
 * list_changes and undo_change: Relay's own change log, scoped to this
 * conversation. Undo goes through the same log the Change Card uses, so a
 * card shows the change as undone and the hash check still refuses to
 * overwrite a later edit.
 */

const ok = (data: unknown): ToolOutcome => ({ ok: true, data });
const fail = (error: string): ToolOutcome => ({ ok: false, error });

const DEFAULT_LIST_LIMIT = 20;
const NOTHING_TO_UNDO =
  "nothing to undo: Relay has not changed anything in an earlier turn of this conversation";
const UNKNOWN_CHANGE = "unknown change id: use list_changes to find one";
const OTHER_THREAD =
  "that change belongs to another conversation and cannot be undone here";
const STOPPED = "stopped by the user before anything was undone";
const BLOCKED_REASON_TEXT: Record<UndoBlockReason, string> = {
  edited: "edited since Relay changed it, so undoing would overwrite that edit",
  removed: "removed since Relay changed it",
  already_undone: "already undone",
  not_found: "no longer found",
  failed: "the undo failed",
  unavailable: "not available to undo right now",
};

/** Summary and id only: never the entity states, so no variable values (FR-46). */
function describe(view: ChangeView) {
  return {
    changeId: view.id,
    turnId: view.turnId,
    summary: view.summary,
    entity: view.entity,
    status: view.status,
    ...(view.reason && { reason: view.reason }),
  };
}

function reasonOf(reason: UndoBlockReason) {
  return { reason, meaning: BLOCKED_REASON_TEXT[reason] };
}

/** The newest prior turn's changes, or why there is nothing to undo; it never reaches an older turn. */
function undoTargets(
  changes: readonly ChangeView[],
  currentTurnId: string,
): { turnId: string; changes: ChangeView[] } | string {
  const prior = latestPriorTurn(changes, currentTurnId);
  if (!prior) return NOTHING_TO_UNDO;
  if (prior.changes.some((change) => change.status === "applied")) return prior;
  const allUndone = prior.changes.every((change) => change.status === "undone");
  const reason = allUndone ? "already_undone" : "unavailable";
  return `nothing to undo: the previous turn's changes are ${BLOCKED_REASON_TEXT[reason]}`;
}

async function undoOne(
  write: WriteContext,
  changes: readonly ChangeView[],
  changeId: string,
): Promise<ToolOutcome> {
  const target = changes.find((change) => change.id === changeId);
  if (!target) {
    const known = await write.log.load(changeId);
    return fail(known ? OTHER_THREAD : UNKNOWN_CHANGE);
  }
  const result = await write.log.undo(changeId);
  if (!result.ok) {
    return fail(
      `not undone: ${BLOCKED_REASON_TEXT[result.reason]} (${result.reason})`,
    );
  }
  return ok({ undone: [describe(result.change)], blocked: [] });
}

async function undoPreviousTurn(
  write: WriteContext,
  changes: readonly ChangeView[],
): Promise<ToolOutcome> {
  const targets = undoTargets(changes, write.origin.turnId);
  if (typeof targets === "string") return fail(targets);
  const result = await write.log.undoTurn(targets.turnId);
  const byId = new Map(targets.changes.map((change) => [change.id, change]));
  const summaryOf = (id: string) => byId.get(id)?.summary ?? "";
  const blocked = result.blocked.map(({ id, reason }) => ({
    changeId: id,
    summary: summaryOf(id),
    ...reasonOf(reason),
  }));
  if (result.undone.length === 0) {
    return fail(
      `nothing was undone: ${blocked.map((b) => `${b.summary} (${b.reason})`).join("; ")}`,
    );
  }
  return ok({
    undone: result.undone.map((id) => ({
      changeId: id,
      summary: summaryOf(id),
    })),
    blocked,
  });
}

const listChangesTool: ToolImpl<"list_changes"> = {
  name: "list_changes",
  refs: () => [],
  run: async ({ limit }, { write }) => {
    if (!write) return fail(WRITE_UNAVAILABLE);
    const changes = await write.log.listThread(write.origin.threadId);
    const newest = changes.slice(-(limit ?? DEFAULT_LIST_LIMIT)).reverse();
    return ok({ count: newest.length, changes: newest.map(describe) });
  },
};

const undoChangeTool: ToolImpl<"undo_change"> = {
  name: "undo_change",
  refs: () => [],
  run: async ({ changeId }, { write, signal }) => {
    if (!write) return fail(WRITE_UNAVAILABLE);
    if (signal?.aborted) return fail(STOPPED);
    const changes = await write.log.listThread(write.origin.threadId);
    return changeId
      ? undoOne(write, changes, changeId)
      : undoPreviousTurn(write, changes);
  },
};

export const changeTools = [listChangesTool, undoChangeTool] as const;
