import type { UIMessage } from "ai";
import type { RelayChatStatus } from "@/hooks/useRelayChat";
import { awaitsUser } from "@/lib/relay/tools/schemas";

/** What Relay is doing right now, for the loading line under the thread. */
export type RelayActivity =
  | { kind: "thinking" }
  | { kind: "tool"; toolName: string; input: unknown };

const TOOL_PART_PREFIX = "tool-";
/** Parts that carry no visible progress, so they never decide the activity. */
const NON_VISIBLE_PART_TYPES = new Set(["step-start", "reasoning"]);
/** Part state while the model is still writing it. */
const STREAMING_STATE = "streaming";
/** Tool part states before a result exists. */
const IN_FLIGHT_TOOL_STATES = new Set(["input-streaming", "input-available"]);

type MessagePart = UIMessage["parts"][number];

const isGenerating = (status: RelayChatStatus): boolean =>
  status === "submitted" || status === "streaming";

function lastVisiblePart(message: UIMessage): MessagePart | undefined {
  return message.parts.findLast(
    (part) => !NON_VISIBLE_PART_TYPES.has(part.type),
  );
}

/**
 * The single activity to show, or null when the turn is idle or assistant text
 * is already streaming (the text itself is the progress). A call that waits for
 * the user shows its card instead of a loading line.
 */
export function deriveActivity(
  messages: UIMessage[],
  status: RelayChatStatus,
): RelayActivity | null {
  if (!isGenerating(status)) return null;
  const last = messages.at(-1);
  if (last?.role !== "assistant") return { kind: "thinking" };
  // Live reasoning text is its own progress; the bare label would repeat it.
  const tail = last.parts.at(-1);
  if (
    tail?.type === "reasoning" &&
    tail.state === STREAMING_STATE &&
    tail.text.trim().length > 0
  ) {
    return null;
  }
  const part = lastVisiblePart(last);
  if (!part) return { kind: "thinking" };
  if (part.type === "text") {
    return part.text.length > 0 ? null : { kind: "thinking" };
  }
  if (!part.type.startsWith(TOOL_PART_PREFIX)) return { kind: "thinking" };
  const call = part as { state: string; input?: unknown };
  if (!IN_FLIGHT_TOOL_STATES.has(call.state)) return { kind: "thinking" };
  const toolName = part.type.slice(TOOL_PART_PREFIX.length);
  if (awaitsUser(toolName, call.input)) return null;
  return { kind: "tool", toolName, input: call.input };
}

/** A request or chain a failed step pointed at; `name` is null when the id matches nothing. */
export type FailedTarget = { kind: "request" | "chain"; name: string | null };

type NameLookup = {
  requestName: (id: string) => string | undefined;
  chainName: (id: string) => string | undefined;
};

const UUID_SHAPE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** True when text would show a raw id, which the user cannot act on. */
export const containsRawId = (text: string): boolean => UUID_SHAPE.test(text);

/**
 * What a failed step was aimed at, so its row can say "Login" instead of an id.
 * Only the request or chain id of the tool input is read; a hallucinated id
 * resolves to a null name rather than being echoed.
 */
export function failedTarget(
  input: unknown,
  lookup: NameLookup,
): FailedTarget | null {
  if (!input || typeof input !== "object") return null;
  const { requestId, chainId } = input as Record<string, unknown>;
  if (typeof requestId === "string") {
    return { kind: "request", name: lookup.requestName(requestId) ?? null };
  }
  if (typeof chainId === "string") {
    return { kind: "chain", name: lookup.chainName(chainId) ?? null };
  }
  return null;
}
