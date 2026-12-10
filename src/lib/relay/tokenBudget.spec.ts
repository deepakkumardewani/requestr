import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { RELAY_KEEP_TOOL_RESULTS } from "./constants";
import {
  capToolResult,
  DIGEST_MAX_CHARS,
  digestBody,
  estimateTokens,
  MAX_TOOL_RESULT_CHARS,
  pageResult,
  prepareBodyForModel,
  RESPONSE_BODY_CAP_CHARS,
  stubOlderToolResults,
  trimHistory,
  truncateHeadTail,
} from "./tokenBudget";

const message = (id: string, role: "user" | "assistant", text: string): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text }],
});

describe("estimateTokens", () => {
  it("uses four characters per token, rounding up", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
  });
});

describe("truncateHeadTail", () => {
  it("leaves short text alone", () => {
    expect(truncateHeadTail("hello")).toEqual({ text: "hello", truncated: false });
  });

  it("keeps head and tail around a marker when over the cap", () => {
    const text = `HEAD${"x".repeat(10_000)}TAIL`;
    const out = truncateHeadTail(text);
    expect(out.truncated).toBe(true);
    expect(out.text.startsWith("HEAD")).toBe(true);
    expect(out.text.endsWith("TAIL")).toBe(true);
    expect(out.text).toContain("[truncated");
    expect(out.text.length).toBeLessThan(RESPONSE_BODY_CAP_CHARS + 100);
  });
});

describe("prepareBodyForModel", () => {
  it("truncates a text body over 4 KB and reports the original size", () => {
    const body = "a".repeat(5000);
    const out = prepareBodyForModel({ body, contentType: "text/plain", sizeBytes: 5000 });
    expect(out).toMatchObject({ kind: "text", truncated: true, totalChars: 5000 });
  });

  it("keeps a small text body whole", () => {
    const out = prepareBodyForModel({ body: "{}", contentType: "application/json", sizeBytes: 2 });
    expect(out).toEqual({ kind: "text", text: "{}", truncated: false, totalChars: 2 });
  });

  it("replaces binary content types with metadata", () => {
    const out = prepareBodyForModel({ body: "xxxx", contentType: "image/png", sizeBytes: 4 });
    expect(out).toEqual({ kind: "binary", contentType: "image/png", sizeBytes: 4 });
  });

  it("detects binary by NUL bytes", () => {
    const out = prepareBodyForModel({ body: "a\u0000b", contentType: "", sizeBytes: 3 });
    expect(out.kind).toBe("binary");
  });
});

describe("capToolResult", () => {
  it("passes small values through", () => {
    expect(capToolResult({ a: [1, 2], b: "x", c: null })).toEqual({ a: [1, 2], b: "x", c: null });
  });

  it("leaves an in-cap result untouched, long strings and long arrays included", () => {
    const value = { s: "z".repeat(9000), rows: Array.from({ length: 80 }, (_, i) => i) };
    expect(capToolResult(value)).toEqual(value);
  });

  it("cuts long strings only once the result is over the cap", () => {
    const out = capToolResult({
      s: "z".repeat(9000),
      t: "y".repeat(9000),
    }) as { s: string };
    expect(out.s).toContain("[truncated");
  });

  it("shrinks an over-cap array to valid JSON with a structured marker", () => {
    const rows = Array.from({ length: 2000 }, (_, i) => ({ id: `id-${i}`, name: `name ${i}` }));
    const out = capToolResult({ ok: true, data: rows }) as { data: unknown[] };
    const serialized = JSON.stringify(out);
    expect(serialized.length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS);
    expect(serialized).not.toContain("more omitted");
    const marker = out.data.at(-1);
    expect(marker).toEqual({
      truncated: true,
      total: 2000,
      shown: out.data.length - 1,
      next: out.data.length - 1,
    });
    expect(out.data.every((row) => typeof row !== "string")).toBe(true);
  });

  it("falls back to a valid-JSON stand-in with no preview slice", () => {
    const wide = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`key${i}`, "v".repeat(300)]),
    );
    const out = capToolResult(wide) as Record<string, unknown>;
    expect(out.truncated).toBe(true);
    expect(out).not.toHaveProperty("preview");
    expect(() => JSON.parse(JSON.stringify(out))).not.toThrow();
  });

  it("keeps the required shape on the truncated stand-in", () => {
    const wide = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`key${i}`, "v".repeat(300)]),
    );
    const out = capToolResult(wide, { workspace: {}, chips: [] });
    expect(out).toMatchObject({ workspace: {}, chips: [], truncated: true });
  });

  it("handles undefined", () => {
    expect(capToolResult(undefined)).toBeUndefined();
  });
});

describe("trimHistory", () => {
  const long = "w".repeat(4000);
  const history = [
    message("u1", "user", long),
    message("a1", "assistant", long),
    message("u2", "user", long),
    message("a2", "assistant", long),
    message("u3", "user", "latest question"),
  ];

  it("keeps everything when it fits", () => {
    const out = trimHistory(history, 100_000);
    expect(out.messages).toHaveLength(5);
    expect(out.droppedTurns).toBe(0);
  });

  it("drops the oldest whole turns first and keeps the latest turn", () => {
    const oneDropped = trimHistory(history, 2100);
    expect(oneDropped.droppedTurns).toBe(1);
    expect(oneDropped.messages.map((m) => m.id)).toEqual(["u2", "a2", "u3"]);
    const out = trimHistory(history, 1000);
    expect(out.droppedTurns).toBe(2);
    expect(out.messages.map((m) => m.id)).toEqual(["u3"]);
  });

  it("keeps the latest turn even when it alone exceeds the budget", () => {
    const out = trimHistory(history, 1);
    expect(out.messages.map((m) => m.id)).toEqual(["u3"]);
  });

  it("handles an empty history", () => {
    expect(trimHistory([])).toEqual({ messages: [], droppedTurns: 0 });
  });

  it("starts a turn on a leading assistant message", () => {
    const out = trimHistory([message("a0", "assistant", "hi"), message("u1", "user", "q")], 100_000);
    expect(out.messages).toHaveLength(2);
  });
});

type ToolState = "output-available" | "input-available" | "approval-requested";

const toolPart = (n: number, state: ToolState = "output-available") =>
  ({
    type: "tool-get_request",
    toolCallId: `call${n}`,
    state,
    input: { id: `r${n}` },
    ...(state === "output-available" ? { output: { ok: true, data: `result ${n}` } } : {}),
  }) as unknown as UIMessage["parts"][number];

const assistant = (id: string, parts: UIMessage["parts"]): UIMessage => ({ id, role: "assistant", parts });

const outputOf = (m: UIMessage, i: number) => (m.parts[i] as { output?: unknown }).output;
const isStub = (output: unknown) => (output as { stubbed?: boolean } | undefined)?.stubbed === true;

describe("stubOlderToolResults (HH-M26)", () => {
  const user = message("u1", "user", "build it");

  it("stubs the earliest results after 8, leaving the latest 6 untouched", () => {
    const parts = Array.from({ length: 8 }, (_, i) => toolPart(i + 1));
    const out = stubOlderToolResults([user, assistant("a1", parts)]);
    const stubbed = out[1].parts.map((_, i) => isStub(outputOf(out[1], i)));
    expect(stubbed).toEqual([true, true, false, false, false, false, false, false]);
    expect(outputOf(out[1], 7)).toEqual({ ok: true, data: "result 8" });
  });

  it("keeps toolCallId, tool type, state and input on a stub so pairing stays valid", () => {
    const out = stubOlderToolResults([user, assistant("a1", Array.from({ length: 8 }, (_, i) => toolPart(i + 1)))]);
    expect(out[1].parts[0]).toMatchObject({
      type: "tool-get_request",
      toolCallId: "call1",
      state: "output-available",
      input: { id: "r1" },
    });
  });

  it("keeps ids, names, kinds and methods of listed items in a stub and drops other fields", () => {
    const listing = {
      type: "tool-list_workspace",
      toolCallId: "call0",
      state: "output-available",
      input: {},
      output: {
        ok: true,
        data: {
          requests: [
            { id: "req-abc", name: "Login", method: "POST", body: "secret-body" },
            { id: "req-def", name: "Profile", method: "GET" },
          ],
          folders: [{ id: "fold-1", name: "Auth", kind: "folder" }],
        },
      },
    } as unknown as UIMessage["parts"][number];
    const parts = [listing, ...Array.from({ length: 8 }, (_, i) => toolPart(i + 1))];
    const out = stubOlderToolResults([user, assistant("a1", parts)]);
    const stub = outputOf(out[1], 0) as { stubbed: boolean; note: string; items: unknown[] };
    expect(stub.stubbed).toBe(true);
    expect(stub.note).toMatch(/Never reconstruct an id/);
    expect(stub.items).toEqual([
      { id: "req-abc", name: "Login", method: "POST" },
      { id: "req-def", name: "Profile", method: "GET" },
      { id: "fold-1", name: "Auth", kind: "folder" },
    ]);
    expect(JSON.stringify(stub)).not.toContain("secret-body");
  });

  it("never stubs pending or awaiting-approval parts, even when they are the oldest", () => {
    const parts = [
      toolPart(1, "input-available"),
      toolPart(2, "approval-requested"),
      ...Array.from({ length: 8 }, (_, i) => toolPart(i + 3)),
    ];
    const out = stubOlderToolResults([user, assistant("a1", parts)]);
    expect(out[1].parts[0]).toEqual(parts[0]);
    expect(out[1].parts[1]).toEqual(parts[1]);
    const finished = out[1].parts.slice(2).map((_, i) => isStub(outputOf(out[1], i + 2)));
    expect(finished.filter(Boolean)).toHaveLength(2);
  });

  it("counts results across messages in the latest turn, oldest first", () => {
    const first = assistant("a1", [toolPart(1), toolPart(2), toolPart(3)]);
    const second = assistant("a2", [toolPart(4), toolPart(5), toolPart(6), toolPart(7), toolPart(8)]);
    const out = stubOlderToolResults([user, first, second]);
    expect([0, 1, 2].map((i) => isStub(outputOf(out[1], i)))).toEqual([true, true, false]);
    expect([0, 1, 2, 3, 4].some((i) => isStub(outputOf(out[2], i)))).toBe(false);
  });

  it("leaves earlier turns alone", () => {
    const earlier = assistant("a0", Array.from({ length: 10 }, (_, i) => toolPart(i + 100)));
    const out = stubOlderToolResults([message("u0", "user", "old"), earlier, user, assistant("a1", [toolPart(1)])]);
    expect(out[1]).toBe(earlier);
  });

  it("returns the same messages when nothing exceeds the keep count", () => {
    const messages = [user, assistant("a1", Array.from({ length: RELAY_KEEP_TOOL_RESULTS }, (_, i) => toolPart(i)))];
    expect(stubOlderToolResults(messages)).toBe(messages);
  });

  it("honours a custom keep count and handles an empty list", () => {
    const out = stubOlderToolResults([user, assistant("a1", [toolPart(1), toolPart(2)])], 1);
    expect(isStub(outputOf(out[1], 0))).toBe(true);
    expect(isStub(outputOf(out[1], 1))).toBe(false);
    expect(stubOlderToolResults([])).toEqual([]);
  });

  it("stubs dynamic tool parts and skips text parts", () => {
    const dynamic = { type: "dynamic-tool", toolName: "x", toolCallId: "d1", state: "output-available", input: {}, output: "big" } as unknown as UIMessage["parts"][number];
    const parts = [{ type: "text", text: "hi" } as UIMessage["parts"][number], dynamic, ...Array.from({ length: 6 }, (_, i) => toolPart(i))];
    const out = stubOlderToolResults([user, assistant("a1", parts)]);
    expect(out[1].parts[0]).toEqual({ type: "text", text: "hi" });
    expect(isStub(outputOf(out[1], 1))).toBe(true);
  });
});

describe("pageResult", () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ id: `request-${i}`, name: `Request ${i}` }));

  it("pages every row exactly once, in order, within the cap", () => {
    const seen: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page: ReturnType<typeof pageResult<(typeof rows)[number]>> = pageResult(rows, { offset });
      expect(JSON.stringify(page).length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS);
      expect(page).toMatchObject({ total: 1000, offset, shown: page.rows.length });
      seen.push(...page.rows.map((row) => row.id));
      offset = page.nextOffset;
    }
    expect(seen).toEqual(rows.map((row) => row.id));
  });

  it("returns total 0 for an empty list", () => {
    expect(pageResult([])).toEqual({ total: 0, shown: 0, offset: 0, nextOffset: null, rows: [] });
  });

  it("returns an empty last page when offset is past the end", () => {
    expect(pageResult(rows, { offset: 5000 })).toMatchObject({ shown: 0, nextOffset: null, rows: [] });
  });

  it("always advances by at least one row", () => {
    const huge = [{ text: "x".repeat(500) }, { text: "y" }];
    expect(pageResult(huge, { budgetChars: 10 })).toMatchObject({ shown: 1, nextOffset: 1 });
  });
});

const product = (i: number) => ({
  id: i,
  title: `Product ${i} with a rather long marketing title that keeps going`,
  description: "d".repeat(180),
  price: 10 + i,
  tags: ["a", "b", "c"],
  dimensions: { width: 1, height: 2, depth: 3 },
  reviews: [{ rating: 5, comment: "c".repeat(120), reviewerEmail: "x@y.test" }],
  images: ["https://cdn.test/1.png", "https://cdn.test/2.png"],
});

describe("digestBody", () => {
  it("digests a 60 KB object body under 3k characters with array lengths and item keys", () => {
    const body = JSON.stringify({
      products: Array.from({ length: 30 }, (_, i) => product(i)),
      total: 194,
      limit: 30,
    });
    const digest = digestBody(body, "application/json");
    const text = JSON.stringify(digest);
    expect(digest?.root).toBe("object");
    expect(text).toContain("array(30)");
    expect(text).toContain("title");
    expect(text).toContain("dimensions");
    expect(text.length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
  });

  it("keeps a wide id-keyed object body under 3k characters", () => {
    const body = JSON.stringify(
      Object.fromEntries(
        Array.from({ length: 3000 }, (_, i) => [`id-${i}`, { name: `n${i}`, tags: [1, 2], meta: { a: i } }]),
      ),
    );
    const digest = digestBody(body, "application/json");
    expect(digest?.root).toBe("object");
    expect(JSON.stringify(digest).length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
  });

  it("guarantees the cap for a pathological 8-keys-by-4-levels body", () => {
    const nest = (depth: number): unknown =>
      depth === 0
        ? "leaf"
        : Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`key_${depth}_${i}`, nest(depth - 1)]));
    const digest = digestBody(JSON.stringify(nest(6)), "application/json");
    expect(digest?.root).toBe("object");
    expect(JSON.stringify(digest).length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
  });

  it("handles an array at the root", () => {
    const digest = digestBody(JSON.stringify([{ a: 1 }, { a: 2, b: "x" }]), "application/json");
    expect(digest).toEqual({
      root: "array",
      shape: {
        $type: "array(2)",
        $items: { a: "number", b: "string" },
        $sample: [{ a: 1 }, { a: 2, b: "x" }],
      },
    });
  });

  it("splits NDJSON by line and parses each", () => {
    const digest = digestBody('{"id":1}\n{"id":2}\n{"id":3}\n', "application/x-ndjson");
    expect(digest?.root).toBe("ndjson");
    expect(JSON.stringify(digest)).toContain("array(3)");
  });

  it("parses SSE data lines and ignores events and DONE", () => {
    const body = 'event: tick\ndata: {"n":1}\n\ndata: {"n":2}\n\ndata: [DONE]\n';
    const digest = digestBody(body, "text/event-stream");
    expect(digest?.root).toBe("sse");
    expect(JSON.stringify(digest)).toContain("array(2)");
  });

  it("collapses levels past depth 4 and clips long sample strings", () => {
    const deep = { a: { b: { c: { d: { e: 1 } } } }, list: [{ text: "z".repeat(500) }] };
    const text = JSON.stringify(digestBody(JSON.stringify(deep), "application/json"));
    expect(text).toContain('"d":"…"');
    expect(text).not.toContain("z".repeat(100));
  });

  it("returns null for text that is not JSON", () => {
    expect(digestBody("plain text body", "text/plain")).toBeNull();
    expect(digestBody("1\n2\n", "text/plain")).toBeNull();
  });
});

describe("prepareBodyForModel digest", () => {
  it("digests an over-cap JSON body instead of cutting it", () => {
    const body = JSON.stringify({ items: Array.from({ length: 300 }, (_, i) => product(i)) });
    const out = prepareBodyForModel({ body, contentType: "application/json", sizeBytes: body.length });
    expect(out).toMatchObject({ kind: "digest", truncated: true, totalChars: body.length });
  });

  it("keeps head/tail for over-cap text that is not JSON", () => {
    const out = prepareBodyForModel({ body: "w ".repeat(5000), contentType: "text/html", sizeBytes: 10000 });
    expect(out).toMatchObject({ kind: "text", truncated: true });
  });
});
