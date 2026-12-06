import { describe, expect, it } from "vitest";
import type { ChangeView } from "./changeLog";
import { relayChangedScripts } from "./scriptGate";

const THREAD = "thread-1";
const OTHER_THREAD = "thread-2";
const REQUEST = "r1";

function change(over: Partial<ChangeView> = {}): ChangeView {
  return {
    id: "change-1",
    afterHash: "hash",
    threadId: THREAD,
    turnId: "turn-1",
    toolCallId: "call-1",
    entity: "request",
    entityId: REQUEST,
    status: "applied",
    summary: "Set scripts",
    before: { preScript: "", postScript: "" },
    after: { preScript: "", postScript: 'rq.environment.set("A", "1");' },
    ...over,
  };
}

describe("relayChangedScripts", () => {
  it("[success] is true when Relay changed this request's script in this conversation", () => {
    expect(relayChangedScripts([change()], THREAD, REQUEST)).toBe(true);
  });

  it("[success] counts a script Relay created with a new request", () => {
    const created = change({ before: null, after: { preScript: "console.log(1);", postScript: "" } });
    expect(relayChangedScripts([created], THREAD, REQUEST)).toBe(true);
  });

  it("[invalid] is false when Relay never changed the script", () => {
    const urlOnly = change({
      before: { url: "a", preScript: "x", postScript: "y" },
      after: { url: "b", preScript: "x", postScript: "y" },
    });
    expect(relayChangedScripts([], THREAD, REQUEST)).toBe(false);
    expect(relayChangedScripts([urlOnly], THREAD, REQUEST)).toBe(false);
  });

  it("[invalid] is false when the change was made in another conversation", () => {
    expect(relayChangedScripts([change({ threadId: OTHER_THREAD })], THREAD, REQUEST)).toBe(false);
  });

  it("[invalid] is false for another request, an undone change or no open thread", () => {
    expect(relayChangedScripts([change({ entityId: "r2" })], THREAD, REQUEST)).toBe(false);
    expect(relayChangedScripts([change({ status: "undone" })], THREAD, REQUEST)).toBe(false);
    expect(relayChangedScripts([change()], null, REQUEST)).toBe(false);
  });
});
