import { useRelayStore } from "@/stores/useRelayStore";
import type { RequestModel } from "@/types";
import { type ChangeView, getRelayChangeLog } from "./changeLog";

type ScriptFields = Pick<RequestModel, "preScript" | "postScript">;

const SCRIPT_KEYS = ["preScript", "postScript"] as const;

function scriptsOf(state: unknown): Partial<ScriptFields> {
  if (state === null || typeof state !== "object") return {};
  return state as Partial<ScriptFields>;
}

/** True when the change wrote different script text than the request had before. */
function changedScripts(change: ChangeView): boolean {
  const before = scriptsOf(change.before);
  const after = scriptsOf(change.after);
  return SCRIPT_KEYS.some((key) => (before[key] ?? "") !== (after[key] ?? ""));
}

/**
 * The light script gate: whether Relay wrote or changed this request's
 * pre/post script in this conversation (any tool, not only
 * `set_request_scripts`). An undone change no longer counts.
 */
export function relayChangedScripts(
  changes: readonly ChangeView[],
  threadId: string | null,
  requestId: string,
): boolean {
  if (!threadId) return false;
  return changes.some(
    (change) =>
      change.threadId === threadId &&
      change.entity === "request" &&
      change.entityId === requestId &&
      change.status !== "undone" &&
      changedScripts(change),
  );
}

/**
 * Same check against the live change log and the open Relay thread. A send
 * card only renders for the thread on screen, so that thread is the one asking.
 */
export function relayChangedScriptsInActiveThread(requestId: string): boolean {
  return relayChangedScripts(
    getRelayChangeLog().cachedViews(),
    useRelayStore.getState().activeThreadId,
    requestId,
  );
}
