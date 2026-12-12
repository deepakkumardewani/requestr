/** @vitest-environment node */
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV3 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAttachmentMetadata } from "@/lib/relay/attachments";
import {
  RELAY_MAX_OUTPUT_TOKENS,
  RELAY_DEFAULT_MAX_STEPS,
  RELAY_MAX_MAX_STEPS,
  RELAY_MAX_STEPS_HEADER,
  RELAY_MIN_MAX_STEPS,
} from "@/lib/relay/constants";
import { TOOL_INVALID_CALL_ERROR } from "@/lib/relay/errors";
import { prepareOutgoingMessages } from "@/lib/relay/outgoingMessages";
import { buildRedactContext } from "@/lib/relay/redact";
import { createFakeStoreAccess } from "@/lib/relay/storeAccess";
import { capToolResult } from "@/lib/relay/tokenBudget";
import { ENV_SECRET_VALUE, JWT_SECRET } from "@/lib/relay/redact.corpus";
import { relayPresetConfig, RELAY_MODEL_ID } from "@/lib/relay/server/model";
import { CORE_TOOLS, toolsForTopic } from "@/lib/relay/capabilities";

const BANNED = new RegExp(
  ["deepseek", "openai", "anthropic", "claude", "gpt", RELAY_MODEL_ID].join("|"),
  "i",
);

const holder = vi.hoisted(() => ({
  model: undefined as unknown,
  modelIds: [] as string[],
  stepCaps: [] as number[],
}));

vi.mock("@/lib/relay/server/model", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/relay/server/model")>();
  return { ...actual, getRelayModel: (id: string) => {
      holder.modelIds.push(id);
      return holder.model;
    },
  };
});

vi.mock("ai", async (importActual) => {
  const actual = await importActual<typeof import("ai")>();
  return {
    ...actual,
    stepCountIs: (n: number) => {
      holder.stepCaps.push(n);
      return actual.stepCountIs(n);
    },
  };
});

import { POST } from "./route";

/** HH-M03: a plain turn sends no more than this many characters of tool definitions. */
const PLAIN_TURN_TOOL_CHARS = 20_000;

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const FINISH = {
  type: "finish" as const,
  finishReason: { unified: "stop" as const, raw: "stop" },
  usage: USAGE,
};

function textModel(options: { withMetadata?: boolean } = {}) {
  const meta = options.withMetadata
    ? { providerMetadata: { deepseek: { cacheHit: 1 } } }
    : {};
  return new MockLanguageModelV3({
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          const parts = [
            { type: "stream-start", warnings: [] },
            {
              type: "response-metadata",
              id: "resp-1",
              modelId: RELAY_MODEL_ID,
            },
            { type: "text-start", id: "t1", ...meta },
            { type: "text-delta", id: "t1", delta: "Hello " },
            { type: "text-delta", id: "t1", delta: "there" },
            { type: "text-end", id: "t1", ...meta },
            { ...FINISH, ...meta },
          ] as LanguageModelV3StreamPart[];
          for (const part of parts) controller.enqueue(part);
          controller.close();
        },
      }),
    }),
  });
}

const userMessage = (text = "hi") => ({
  id: "u1",
  role: "user",
  parts: [{ type: "text", text }],
});

function chatRequest(
  body: unknown,
  init: { headers?: Record<string, string>; signal?: AbortSignal } = {},
): Request {
  return new Request("http://localhost/api/relay/chat", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      ...init.headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: init.signal,
  });
}

beforeEach(() => {
  vi.stubEnv("RELAY_API_KEY", "test-key");
  vi.stubEnv("NEXT_PUBLIC_RELAY_ENABLED", "true");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  holder.model = textModel();
  holder.stepCaps.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/relay/chat reasoning", () => {
  it("streams reasoning and redacts secrets in its deltas", async () => {
    holder.model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            const parts = [
              { type: "stream-start", warnings: [] },
              { type: "reasoning-start", id: "r1" },
              {
                type: "reasoning-delta",
                id: "r1",
                delta: "The header is Bearer abcdef1234567890SECRET ok",
              },
              { type: "reasoning-end", id: "r1" },
              { type: "text-start", id: "t1" },
              { type: "text-delta", id: "t1", delta: "Done" },
              { type: "text-end", id: "t1" },
              FINISH,
            ] as LanguageModelV3StreamPart[];
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      }),
    });
    const res = await POST(
      chatRequest({ messages: [userMessage()] }, { headers: { "x-real-ip": "10.1.1.9" } }),
    );
    const text = await res.text();
    expect(text).toContain('"type":"reasoning-delta"');
    expect(text).toContain("[redacted]");
    expect(text).not.toContain("abcdef1234567890SECRET");
  });
});

describe("POST /api/relay/chat streaming", () => {
  it("streams a turn with a UI message stream", async () => {
    const res = await POST(
      chatRequest({ messages: [userMessage()] }, { headers: { "x-real-ip": "10.1.1.1" } }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('"type":"text-delta"');
    expect(text).toContain("Hello ");
    expect(text).toContain("[DONE]");
  });

  it("passes the non-thinking options and output cap to the model", async () => {
    const model = textModel();
    holder.model = model;
    await (await POST(chatRequest({ messages: [userMessage()] }))).text();
    const call = model.doStreamCalls[0];
    expect(call.providerOptions).toEqual(relayPresetConfig("balanced").providerOptions);
    expect(holder.modelIds.at(-1)).toBe(RELAY_MODEL_ID);
    expect(call.maxOutputTokens).toBe(RELAY_MAX_OUTPUT_TOKENS);
  });

  it("uses the preset header, and a forged one falls back to balanced", async () => {
    for (const [value, expected] of [
      ["fast", "fast"],
      ["deep", "deep"],
      ["bogus-model", "balanced"],
    ] as const) {
      const model = textModel();
      holder.model = model;
      await (
        await POST(
          chatRequest(
            { messages: [userMessage()] },
            { headers: { "x-relay-preset": value } },
          ),
        )
      ).text();
      expect(model.doStreamCalls[0].providerOptions).toEqual(
        relayPresetConfig(expected).providerOptions,
      );
      expect(holder.modelIds.at(-1)).toBe(relayPresetConfig(expected).modelId);
    }
  });

  it("turns thinking off on a follow-up request after an ok tool result", async () => {
    const model = textModel();
    holder.model = model;
    const followUp = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "plan", state: "done" },
        {
          type: "tool-get_request",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: { ok: true },
        },
      ],
    };
    await (
      await POST(chatRequest({ messages: [userMessage(), followUp] }))
    ).text();
    expect(model.doStreamCalls[0].providerOptions).toEqual({
      deepseek: { thinking: { type: "disabled" } },
    });
  });

  it("emits no vendor token, model id or provider metadata in any chunk or header", async () => {
    holder.model = textModel({ withMetadata: true });
    const res = await POST(chatRequest({ messages: [userMessage()] }));
    const headers = JSON.stringify([...res.headers.entries()]);
    const text = await res.text();
    expect(text).not.toMatch(BANNED);
    expect(text).not.toContain("providerMetadata");
    expect(headers).not.toMatch(BANNED);
  });

  it("aborts upstream when the request is aborted", async () => {
    let upstream: AbortSignal | undefined;
    holder.model = new MockLanguageModelV3({
      doStream: async (options) => {
        upstream = options.abortSignal;
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: "stream-start", warnings: [] });
              controller.enqueue({ type: "text-start", id: "t1" });
              controller.enqueue({ type: "text-delta", id: "t1", delta: "x" });
            },
          }),
        };
      },
    });
    const controller = new AbortController();
    const res = await POST(
      chatRequest({ messages: [userMessage()] }, { signal: controller.signal }),
    );
    const reader = res.body!.getReader();
    await reader.read();
    controller.abort();
    await vi.waitFor(() => expect(upstream?.aborted).toBe(true));
  });
});

describe("step cap", () => {
  const assistantWithSteps = (steps: number) => ({
    id: "a1",
    role: "assistant",
    parts: Array.from({ length: steps }, () => ({ type: "step-start" })),
  });

  it("bounds a request at the fixed step budget", async () => {
    await (await POST(chatRequest({ messages: [userMessage()] }))).text();
    expect(holder.stepCaps).toEqual([RELAY_DEFAULT_MAX_STEPS]);
  });

  it("does not derive the cap from client step-start parts", async () => {
    const messages = [userMessage(), assistantWithSteps(RELAY_DEFAULT_MAX_STEPS)];
    const res = await POST(chatRequest({ messages }));
    await res.text();
    expect(res.status).toBe(200);
    expect(holder.stepCaps).toEqual([RELAY_DEFAULT_MAX_STEPS]);
  });
});

describe("step cap setting", () => {
  const capFor = async (header?: string) => {
    holder.stepCaps.length = 0;
    const headers: Record<string, string> =
      header === undefined ? {} : { [RELAY_MAX_STEPS_HEADER]: header };
    await (
      await POST(chatRequest({ messages: [userMessage()] }, { headers }))
    ).text();
    return holder.stepCaps;
  };

  it("uses the client's value when it is in range", async () => {
    expect(await capFor("25")).toEqual([25]);
  });

  it.each([
    ["1", RELAY_MIN_MAX_STEPS],
    ["9999", RELAY_MAX_MAX_STEPS],
    ["-5", RELAY_MIN_MAX_STEPS],
  ])("clamps %s into the allowed range", async (sent, expected) => {
    expect(await capFor(sent)).toEqual([expected]);
  });

  it.each(["abc", "", "NaN", "Infinity"])(
    "falls back to the default for %j",
    async (sent) => {
      expect(await capFor(sent)).toEqual([RELAY_DEFAULT_MAX_STEPS]);
    },
  );
});

describe("rejections return a mapped Relay code only", () => {
  it("rejects an oversize body with context_too_long", async () => {
    const res = await POST(
      chatRequest({ messages: [userMessage("x".repeat(300 * 1024))] }),
    );
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "context_too_long" });
  });

  it.each([
    ["invalid JSON", "{nope"],
    ["missing messages", {}],
    ["empty messages", { messages: [] }],
    ["bad role", { messages: [{ id: "1", role: "system", parts: [] }] }],
  ])("rejects %s with 400", async (_label, body) => {
    const res = await POST(chatRequest(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "relay_unavailable" });
  });

  it("rejects a cross-origin browser call", async () => {
    const res = await POST(
      chatRequest(
        { messages: [userMessage()] },
        { headers: { origin: "https://evil.example", host: "localhost" } },
      ),
    );
    expect(res.status).toBe(403);
  });

  it("rejects a cross-origin call whose Origin header is not a URL", async () => {
    const res = await POST(
      chatRequest(
        { messages: [userMessage()] },
        { headers: { origin: "not a url", host: "localhost" } },
      ),
    );
    expect(res.status).toBe(403);
  });

  it("maps a failure thrown while starting the stream to 502 with a code only", async () => {
    holder.model = { specificationVersion: "v0", provider: "p", modelId: "m" };
    const res = await POST(chatRequest({ messages: [userMessage()] }));
    expect(res.status).toBe(502);
    expect(Object.keys(await res.json())).toEqual(["error"]);
  });

  it("accepts a same-origin browser call", async () => {
    const res = await POST(
      chatRequest(
        { messages: [userMessage()] },
        { headers: { origin: "http://localhost", host: "localhost" } },
      ),
    );
    expect(res.status).toBe(200);
    await res.text();
  });

  it("returns 404 not_configured when the flag is off", async () => {
    vi.stubEnv("NEXT_PUBLIC_RELAY_ENABLED", "false");
    const res = await POST(chatRequest({ messages: [userMessage()] }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_configured" });
  });

  it("returns not_configured without env var names when the key is missing", async () => {
    vi.stubEnv("RELAY_API_KEY", "");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    const res = await POST(chatRequest({ messages: [userMessage()] }));
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ error: "not_configured" });
    expect(text).not.toMatch(/KEY|RELAY_|DEEPSEEK/);
  });

  it("returns 429 with Retry-After once the user limit trips", async () => {
    const headers = { "x-relay-user": "rate-limit-user", "x-real-ip": "10.2.2.2" };
    let last: Response | undefined;
    for (let i = 0; i < 31; i += 1) {
      last = await POST(chatRequest({ messages: [userMessage()] }, { headers }));
      await last.text();
    }
    expect(last?.status).toBe(429);
    expect(Number(last?.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("maps a provider failure to a code with no provider text", async () => {
    holder.model = new MockLanguageModelV3({
      doStream: async () => {
        throw Object.assign(
          new Error("Authentication Fails, Your api key: ****-000 (request_id: 9)"),
          { statusCode: 401 },
        );
      },
    });
    const res = await POST(chatRequest({ messages: [userMessage()] }));
    const text = await res.text();
    expect(text).toContain('"errorText":"not_configured"');
    expect(text).not.toMatch(/request_id|api key|\*\*\*\*/i);
  });
});

describe("tools and context", () => {
  const context = {
    workspace: { counts: { requests: 1 } },
    chips: [{ kind: "request", id: "r1", label: "Get thing" }],
  };

  it("passes only the core tools on a plain turn, within the payload budget (HH-M03)", async () => {
    const model = textModel();
    holder.model = model;
    await (await POST(chatRequest({ messages: [userMessage()], context }))).text();
    const names = (model.doStreamCalls[0].tools ?? []).map((t) => t.name).sort();
    expect(names).toEqual([...CORE_TOOLS].sort());
    expect(JSON.stringify(model.doStreamCalls[0].tools).length).toBeLessThanOrEqual(PLAIN_TURN_TOOL_CHARS);
  });

  const toolNames = (model: MockLanguageModelV3) =>
    new Set((model.doStreamCalls[0].tools ?? []).map((t) => t.name));

  async function sentTools(messages: unknown[]) {
    const model = textModel();
    holder.model = model;
    await (await POST(chatRequest({ messages }))).text();
    return toolNames(model);
  }

  const withMetadata = (metadata: unknown) => ({ ...userMessage(), metadata });
  const loadToolsCall = (topic: string) => ({
    id: "a1",
    role: "assistant",
    parts: [{ type: "tool-load_tools", toolCallId: "l1", state: "output-available", input: { topics: [topic] }, output: {} }],
  });

  it("adds the slash command's topic to the core tools (HH-M03)", async () => {
    const names = await sentTools([withMetadata({ slashCommand: "run" })]);
    for (const tool of [...CORE_TOOLS, ...toolsForTopic("run")]) expect(names).toContain(tool);
    expect(names.size).toBe(CORE_TOOLS.size + toolsForTopic("run").length);
  });

  it("adds a topic for each attached item kind (HH-M03)", async () => {
    const names = await sentTools([
      withMetadata({ attachments: [{ kind: "collection", id: "c1", label: "C" }, { kind: "bogus" }, null] }),
    ]);
    for (const tool of toolsForTopic("organize")) expect(names).toContain(tool);
    expect(names.has("create_request")).toBe(false);
  });

  it("adds topics opened by load_tools in the current turn (HH-M03)", async () => {
    const names = await sentTools([userMessage(), loadToolsCall("settings")]);
    for (const tool of toolsForTopic("settings")) expect(names).toContain(tool);
  });

  it("keeps groups opened in earlier turns so a follow-up can call them, and ignores unknown topics", async () => {
    const before = await sentTools([userMessage(), loadToolsCall("settings"), { ...userMessage("again"), id: "u2" }]);
    for (const tool of toolsForTopic("settings")) expect(before).toContain(tool);
    const bogus = await sentTools([userMessage(), loadToolsCall("nonsense")]);
    expect(bogus).toEqual(new Set(CORE_TOOLS));
  });

  it("keeps a tool that was already called this turn so its pending result is not orphaned", async () => {
    const names = await sentTools([
      userMessage(),
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "tool-delete_requests", toolCallId: "d1", state: "input-available", input: {} }],
      },
    ]);
    expect(names).toContain("delete_requests");
  });

  it("puts the permission mode in the system prompt (L-01)", async () => {
    const model = textModel();
    holder.model = model;
    const ctx = { workspace: {}, chips: [], permissionMode: "skip" };
    await (await POST(chatRequest({ messages: [userMessage()], context: ctx }))).text();
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain("Permission mode: Skip");
  });

  it("streams a tool call to the client without running it", async () => {
    holder.model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            const parts = [
              { type: "stream-start", warnings: [] },
              {
                type: "tool-call",
                toolCallId: "call1",
                toolName: "get_workspace_summary",
                input: "{}",
              },
              {
                ...FINISH,
                finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
              },
            ] as LanguageModelV3StreamPart[];
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      }),
    });
    const text = await (await POST(chatRequest({ messages: [userMessage()] }))).text();
    expect(text).toContain('"type":"tool-input-available"');
    expect(text).not.toContain("tool-output-available");
  });

  it("reports a malformed tool call as one that never ran, not as an outage", async () => {
    holder.model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            const parts = [
              { type: "stream-start", warnings: [] },
              {
                type: "tool-call",
                toolCallId: "bad1",
                toolName: "get_workspace_summary",
                // Unquoted value: the provider sent arguments that are not JSON.
                input: '{"name": New Request}',
              },
              {
                ...FINISH,
                finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
              },
            ] as LanguageModelV3StreamPart[];
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      }),
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const text = await (await POST(chatRequest({ messages: [userMessage()] }))).text();
    expect(text).toContain('"type":"tool-output-error"');
    expect(text).toContain(TOOL_INVALID_CALL_ERROR);
    expect(text).not.toContain("relay_unavailable");
  });

  it("puts the snapshot in the system prompt as fenced data", async () => {
    const model = textModel();
    holder.model = model;
    await (await POST(chatRequest({ messages: [userMessage()], context }))).text();
    const system = JSON.stringify(model.doStreamCalls[0].prompt[0]);
    expect(system).toContain("workspace-context");
    expect(system).toContain("Get thing");
  });

  it("rejects a context that still holds a secret", async () => {
    const leaky = {
      ...context,
      activeTab: { url: `https://a.test/?token=${JWT_SECRET}`, auth: { token: JWT_SECRET } },
    };
    const res = await POST(chatRequest({ messages: [userMessage()], context: leaky }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "relay_unavailable" });
  });

  it("rejects history whose tool output still holds a secret", async () => {
    const leaky = {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-get_request",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: { note: `key ${JWT_SECRET}` },
        },
      ],
    };
    const res = await POST(chatRequest({ messages: [userMessage(), leaky] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "relay_unavailable" });
  });

  it("accepts deeply nested history and context the client already redacted", async () => {
    const nest = (levels: number) =>
      Array.from({ length: levels }).reduce<unknown>((inner) => ({ inner }), "leaf");
    const deepTool = {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-get_request",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: nest(23),
        },
      ],
    };
    const deepContext = { ...context, activeTab: nest(23) };
    const res = await POST(chatRequest({ messages: [userMessage(), deepTool], context: deepContext }));
    expect(res.status).toBe(200);
    await res.text();
  });

  it("rejects a malformed context", async () => {
    const res = await POST(chatRequest({ messages: [userMessage()], context: { workspace: 1 } }));
    expect(res.status).toBe(400);
  });

  it("accepts a truncated context that keeps the required shape", async () => {
    const wide = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`key${i}`, "v".repeat(300)]),
    );
    const truncated = capToolResult(wide, { workspace: {}, chips: [] });
    const res = await POST(chatRequest({ messages: [userMessage()], context: truncated }));
    expect(res.status).toBe(200);
    await res.text();
  });

  it.each([true, false])(
    "accepts a detail-bearing message and keeps secrets out with shareValues=%s",
    async (shareValues) => {
      const { access, state } = createFakeStoreAccess({
        environments: [
          {
            id: "e1",
            name: "Prod",
            variables: [
              { id: "v1", key: "host", initialValue: "api.test", currentValue: "api.test", isSecret: false },
              { id: "v2", key: "apiKey", initialValue: ENV_SECRET_VALUE, currentValue: ENV_SECRET_VALUE, isSecret: true },
            ],
            createdAt: 0,
            updatedAt: 0,
          },
        ],
      });
      const attachments = buildAttachmentMetadata([{ kind: "environment", id: "e1", label: "Prod" }], access);
      const messages = await prepareOutgoingMessages(
        [{ ...userMessage("what is this?"), metadata: { attachments } } as never],
        { store: access, redact: buildRedactContext(state.environments, shareValues) },
      );
      const model = textModel();
      holder.model = model;
      const res = await POST(chatRequest({ messages, context }));
      expect(res.status).toBe(200);
      await res.text();
      const prompt = JSON.stringify(model.doStreamCalls[0].prompt);
      expect(prompt).toContain("apiKey");
      expect(prompt).not.toContain(ENV_SECRET_VALUE);
      expect(prompt.includes("api.test")).toBe(shareValues);
    },
  );

  it("still accepts a request with no context", async () => {
    const res = await POST(chatRequest({ messages: [userMessage()] }));
    expect(res.status).toBe(200);
    await res.text();
  });
});
