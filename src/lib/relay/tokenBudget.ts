import type { UIMessage } from "ai";
import { RELAY_KEEP_TOOL_RESULTS } from "./constants";

/** Input budget per request (NFR-4). */
export const RELAY_INPUT_TOKEN_BUDGET = 24_000;
/** Largest chat request body the route accepts (NFR-4). */
export const RELAY_MAX_BODY_BYTES = 256 * 1024;
/** Response bodies handed to the model are cut to this many characters (FR-52). */
export const RESPONSE_BODY_CAP_CHARS = 4096;
/** Most ids a stubbed tool result keeps in its digest. */
export const MAX_RESULT_ARRAY_ITEMS = 50;
/** A whole serialized tool result is cut to this many characters. */
export const MAX_TOOL_RESULT_CHARS = 16_000;

const CHARS_PER_TOKEN = 4;
const HEAD_SHARE = 0.75;
const NUL = "\u0000";
const BINARY_CONTENT_TYPE =
  /^(image|audio|video|font)\/|application\/(octet-stream|pdf|zip|gzip|x-tar|x-7z|vnd\.)/i;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Head and tail survive; the middle is replaced by a marker saying how much was cut. */
export function truncateHeadTail(
  text: string,
  cap: number = RESPONSE_BODY_CAP_CHARS,
): { text: string; truncated: boolean } {
  if (text.length <= cap) return { text, truncated: false };
  const head = Math.floor(cap * HEAD_SHARE);
  const tail = cap - head;
  const omitted = text.length - cap;
  return {
    text: `${text.slice(
      0,
      head,
    )}\n...[truncated ${omitted} characters]...\n${text.slice(
      text.length - tail,
    )}`,
    truncated: true,
  };
}

export type BodyForModel =
  | { kind: "text"; text: string; truncated: boolean; totalChars: number }
  | { kind: "binary"; contentType: string; sizeBytes: number };

function looksBinary(body: string, contentType: string): boolean {
  return BINARY_CONTENT_TYPE.test(contentType) || body.includes(NUL);
}

/** Text bodies are truncated; binary ones are replaced by metadata (FR-52, FR-46). */
export function prepareBodyForModel(input: {
  body: string;
  contentType: string;
  sizeBytes: number;
}): BodyForModel {
  const { body, contentType, sizeBytes } = input;
  if (looksBinary(body, contentType)) {
    return { kind: "binary", contentType, sizeBytes };
  }
  const { text, truncated } = truncateHeadTail(body);
  return { kind: "text", text, truncated, totalChars: body.length };
}

/** Page rows leave this much of the result cap for the envelope around them. */
export const PAGE_ENVELOPE_RESERVE_CHARS = 1_500;

export type PageEnvelope = {
  total: number;
  shown: number;
  offset: number;
  /** Where the next page starts; null on the last page. */
  nextOffset: number | null;
};

export type PagedResult<T> = PageEnvelope & { rows: T[] };

/** For lists paged by the caller (limit/offset) rather than by size. */
export function pageEnvelope(
  total: number,
  offset: number,
  shown: number,
): PageEnvelope {
  const end = offset + shown;
  return { total, shown, offset, nextOffset: end < total ? end : null };
}

/**
 * The one contract for any list that can outgrow a tool result: a page that
 * fits `budgetChars` plus the numbers needed to fetch the rest. At least one
 * row is returned per page so paging always advances.
 */
export function pageResult<T>(
  rows: readonly T[],
  options: { offset?: number; budgetChars?: number } = {},
): PagedResult<T> {
  const total = rows.length;
  const offset = Math.min(Math.max(options.offset ?? 0, 0), total);
  const budget =
    options.budgetChars ?? MAX_TOOL_RESULT_CHARS - PAGE_ENVELOPE_RESERVE_CHARS;
  let used = 0;
  let end = offset;
  while (end < total) {
    const size = (JSON.stringify(rows[end]) ?? "null").length + 1;
    if (end > offset && used + size > budget) break;
    used += size;
    end += 1;
  }
  return {
    ...pageEnvelope(total, offset, end - offset),
    rows: rows.slice(offset, end) as T[],
  };
}

type ArrayMarker = {
  truncated: true;
  total: number;
  shown: number;
  next: number;
};

const isArrayMarker = (item: unknown): item is ArrayMarker =>
  typeof item === "object" &&
  item !== null &&
  (item as ArrayMarker).truncated === true &&
  typeof (item as ArrayMarker).next === "number";

function capStrings(value: unknown): unknown {
  if (typeof value === "string") return truncateHeadTail(value).text;
  if (Array.isArray(value)) return value.map(capStrings);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, capStrings(item)]),
    );
  }
  return value;
}

const sizeOf = (value: unknown): number =>
  (JSON.stringify(value) ?? "null").length;

function collectArrays(value: unknown, found: unknown[][] = []): unknown[][] {
  if (Array.isArray(value)) found.push(value);
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) collectArrays(child, found);
  }
  return found;
}

/** Halves the biggest array that still has more than one real row; false when none is left. */
function shrinkLargestArray(root: unknown): boolean {
  const candidates = collectArrays(root)
    .map((array) => ({
      array,
      rows: array.filter((item) => !isArrayMarker(item)),
    }))
    .filter(({ rows }) => rows.length > 1)
    .sort((a, b) => sizeOf(b.array) - sizeOf(a.array));
  const target = candidates[0];
  if (!target) return false;
  const marker = target.array.find(isArrayMarker);
  const total = marker ? marker.total : target.rows.length;
  const shown = Math.ceil(target.rows.length / 2);
  target.array.splice(0, target.array.length, ...target.rows.slice(0, shown), {
    truncated: true,
    total,
    shown,
    next: shown,
  });
  return true;
}

/**
 * Keeps a tool result inside MAX_TOOL_RESULT_CHARS and always valid JSON
 * (FR-46). A result already within the cap is returned untouched, so nothing
 * is cut twice. An over-cap one first has long strings cut, then its largest
 * arrays halved, each leaving a `{truncated, total, shown, next}` marker.
 * `requiredShape` is kept on the last-resort stand-in so a consumer that
 * validates the shape (the route's context) still accepts it.
 */
export function capToolResult(
  value: unknown,
  requiredShape: Record<string, unknown> = {},
): unknown {
  if (sizeOf(value) <= MAX_TOOL_RESULT_CHARS) return value;
  const working = JSON.parse(JSON.stringify(capStrings(value)) ?? "null");
  while (sizeOf(working) > MAX_TOOL_RESULT_CHARS) {
    if (!shrinkLargestArray(working)) {
      return {
        ...requiredShape,
        truncated: true,
        note: "result too large to return; narrow the request",
      };
    }
  }
  return working;
}

type TurnSized = { messages: UIMessage[]; tokens: number };

function messageTokens(message: UIMessage): number {
  return estimateTokens(JSON.stringify(message.parts));
}

/** A turn starts at a user message and runs until the next one. */
function splitTurns(messages: UIMessage[]): UIMessage[][] {
  return messages.reduce<UIMessage[][]>((turns, message) => {
    if (message.role === "user" || turns.length === 0) turns.push([message]);
    else turns[turns.length - 1].push(message);
    return turns;
  }, []);
}

export type TrimmedHistory = {
  messages: UIMessage[];
  /** Whole turns removed from the front to fit the budget. */
  droppedTurns: number;
};

/**
 * Drops the oldest turns until the history fits `budgetTokens`. The latest
 * turn always stays, even when it alone exceeds the budget (FR-50).
 */
export function trimHistory(
  messages: UIMessage[],
  budgetTokens: number = RELAY_INPUT_TOKEN_BUDGET,
): TrimmedHistory {
  const turns: TurnSized[] = splitTurns(messages).map((turn) => ({
    messages: turn,
    tokens: turn.reduce((sum, message) => sum + messageTokens(message), 0),
  }));
  let total = turns.reduce((sum, turn) => sum + turn.tokens, 0);
  let dropped = 0;
  while (turns.length - dropped > 1 && total > budgetTokens) {
    total -= turns[dropped].tokens;
    dropped += 1;
  }
  return {
    messages: turns.slice(dropped).flatMap((turn) => turn.messages),
    droppedTurns: dropped,
  };
}

type Part = UIMessage["parts"][number];

/** Only finished results are stubbed; pending and awaiting-approval parts must stay intact (A18). */
const STUBBABLE_STATES = new Set(["output-available"]);
const STUB_NOTE =
  "Older tool result shortened to save space. Ids and names are kept; read the item again if you need more. Never reconstruct an id.";

type DigestEntry = {
  id: string;
  name?: string;
  kind?: string;
  method?: string;
};

const asText = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

function toDigestEntry(node: Record<string, unknown>): DigestEntry | undefined {
  const id = asText(node.id);
  if (!id) return undefined;
  const entry: DigestEntry = { id };
  const name = asText(node.name);
  const kind = asText(node.kind);
  const method = asText(node.method);
  if (name) entry.name = name;
  if (kind) entry.kind = kind;
  if (method) entry.method = method;
  return entry;
}

/** Walks the output and keeps every `{id, name, kind|method}` found, capped. */
function collectDigest(
  value: unknown,
  found: DigestEntry[] = [],
): DigestEntry[] {
  if (
    found.length >= MAX_RESULT_ARRAY_ITEMS ||
    typeof value !== "object" ||
    value === null
  ) {
    return found;
  }
  if (!Array.isArray(value)) {
    const entry = toDigestEntry(value as Record<string, unknown>);
    if (entry) found.push(entry);
  }
  for (const child of Object.values(value)) collectDigest(child, found);
  return found.slice(0, MAX_RESULT_ARRAY_ITEMS);
}

function buildStubOutput(output: unknown) {
  return { stubbed: true, note: STUB_NOTE, items: collectDigest(output) };
}

function isStubbableResult(part: Part): boolean {
  const state = (part as { state?: string }).state;
  const isTool = part.type.startsWith("tool-") || part.type === "dynamic-tool";
  return isTool && state !== undefined && STUBBABLE_STATES.has(state);
}

/**
 * Replaces the output of all but the newest `keep` finished tool results in the
 * latest turn. toolCallId, tool type, state and input stay, so call/result
 * pairing remains valid (HH-M26).
 */
export function stubOlderToolResults(
  messages: UIMessage[],
  keep: number = RELAY_KEEP_TOOL_RESULTS,
): UIMessage[] {
  const turn = splitTurns(messages).at(-1) ?? [];
  const turnStart = messages.length - turn.length;
  const total = turn.reduce(
    (sum, message) => sum + message.parts.filter(isStubbableResult).length,
    0,
  );
  let toStub = total - keep;
  if (toStub <= 0) return messages;
  return messages.map((message, index) => {
    if (index < turnStart || toStub <= 0) return message;
    const parts = message.parts.map((part) => {
      if (toStub <= 0 || !isStubbableResult(part)) return part;
      toStub -= 1;
      return {
        ...part,
        output: buildStubOutput((part as { output?: unknown }).output),
      } as Part;
    });
    return { ...message, parts };
  });
}
