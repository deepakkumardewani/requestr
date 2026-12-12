import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RelayError } from "@/lib/relay/errors";

const mocks = vi.hoisted(() => {
  const modelFor = vi.fn((id: string) => ({ modelId: id }));
  return { modelFor, createDeepSeek: vi.fn(() => modelFor) };
});

vi.mock("@ai-sdk/deepseek", () => ({ createDeepSeek: mocks.createDeepSeek }));

import {
  RELAY_MODEL_ID,
  getRelayApiKey,
  getRelayModel,
  isRelayConfigured,
  relayPresetConfig,
  stripStaleReasoning,
  thinkingForRequest,
  type PolicyMessage,
} from "./model";

beforeEach(() => {
  vi.stubEnv("RELAY_API_KEY", "");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("relay model contract", () => {
  it("uses deepseek-v4-pro", () => {
    expect(RELAY_MODEL_ID).toBe("deepseek-v4-pro");
  });

  it("requests the default model id from the provider", () => {
    vi.stubEnv("RELAY_API_KEY", "k");
    expect(getRelayModel()).toEqual({ modelId: "deepseek-v4-pro" });
  });

  it("defaults to balanced: pro with low effort", () => {
    expect(relayPresetConfig(undefined)).toEqual({
      modelId: "deepseek-v4-pro",
      providerOptions: {
        deepseek: { thinking: { type: "enabled" }, reasoningEffort: "low" },
      },
    });
  });

  it("maps deep to pro with high effort and fast to flash without thinking", () => {
    expect(relayPresetConfig("deep").providerOptions).toEqual({
      deepseek: { thinking: { type: "enabled" }, reasoningEffort: "high" },
    });
    expect(relayPresetConfig("fast")).toEqual({
      modelId: "deepseek-flash",
      providerOptions: { deepseek: { thinking: { type: "disabled" } } },
    });
  });

  it("falls back to balanced for a forged preset", () => {
    expect(relayPresetConfig("max")).toEqual(relayPresetConfig("balanced"));
    expect(relayPresetConfig("../../gpt")).toEqual(relayPresetConfig("balanced"));
  });

  it("passes no temperature or penalties", () => {
    const serialized = JSON.stringify(relayPresetConfig("deep").providerOptions).toLowerCase();
    for (const forbidden of [
      "temperature",
      "top_p",
      "topp",
      "presence",
      "frequency",
      "penalty",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});

describe("relay api key", () => {
  it("is unset and not configured without any env key", () => {
    expect(getRelayApiKey()).toBeUndefined();
    expect(isRelayConfigured()).toBe(false);
  });

  it("prefers RELAY_API_KEY over the legacy name", () => {
    vi.stubEnv("RELAY_API_KEY", "new");
    vi.stubEnv("DEEPSEEK_API_KEY", "old");
    expect(getRelayApiKey()).toBe("new");
  });

  it("falls back to DEEPSEEK_API_KEY", () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "old");
    expect(getRelayApiKey()).toBe("old");
    expect(isRelayConfigured()).toBe(true);
  });
});

describe("getRelayModel", () => {
  it("throws not_configured without a key and builds no provider", () => {
    expect(() => getRelayModel()).toThrow(RelayError);
    expect(mocks.createDeepSeek).not.toHaveBeenCalled();
  });

  it("builds the provider with the key and an explicit model id", () => {
    vi.stubEnv("RELAY_API_KEY", "secret");
    expect(getRelayModel("other-model")).toEqual({ modelId: "other-model" });
    expect(mocks.createDeepSeek).toHaveBeenCalledWith({ apiKey: "secret" });
  });
});

const ENABLED_LOW = relayPresetConfig("balanced").providerOptions;
const DISABLED = { deepseek: { thinking: { type: "disabled" } } };

const user: PolicyMessage = { role: "user", parts: [{ type: "text", text: "hi" }] };
const reasoning = { type: "reasoning", text: "thought", state: "done" };
const call = (output: unknown, state = "output-available") => ({
  type: "tool-get_request",
  state,
  output,
});
const assistant = (...parts: PolicyMessage["parts"]): PolicyMessage => ({
  role: "assistant",
  parts,
});

describe("thinkingForRequest", () => {
  it("thinks on the planning step (user message last)", () => {
    expect(thinkingForRequest([user], "balanced")).toEqual(ENABLED_LOW);
    expect(thinkingForRequest([user], "deep")).toEqual(
      relayPresetConfig("deep").providerOptions,
    );
  });

  it("stops thinking on a follow-up after all-ok tool outputs", () => {
    const history = [user, assistant(reasoning, call({ ok: true }))];
    expect(thinkingForRequest(history, "balanced")).toEqual(DISABLED);
  });

  it("thinks again after an output-error when the turn kept its reasoning", () => {
    const history = [
      user,
      assistant(reasoning, call(undefined, "output-error")),
    ];
    expect(thinkingForRequest(history, "balanced")).toEqual(ENABLED_LOW);
  });

  it("thinks again after an {ok:false} output", () => {
    const history = [user, assistant(reasoning, call({ ok: false }))];
    expect(thinkingForRequest(history, "balanced")).toEqual(ENABLED_LOW);
  });

  it("stays disabled on failure when an earlier tool step had no reasoning (API 400)", () => {
    const history = [
      user,
      assistant(
        reasoning,
        call({ ok: true }),
        { type: "step-start" },
        call({ ok: true }),
        { type: "step-start" },
        call({ ok: false }),
      ),
    ];
    expect(thinkingForRequest(history, "balanced")).toEqual(DISABLED);
  });

  it("never thinks on fast", () => {
    expect(thinkingForRequest([user], "fast")).toEqual(DISABLED);
    const failed = [user, assistant(reasoning, call({ ok: false }))];
    expect(thinkingForRequest(failed, "fast")).toEqual(DISABLED);
  });
});

describe("stripStaleReasoning", () => {
  it("drops earlier turns' reasoning, keeps the current turn's", () => {
    const history = [
      user,
      assistant(reasoning, { type: "text", text: "a" }),
      user,
      assistant(reasoning, call({ ok: true })),
    ];
    const stripped = stripStaleReasoning(history);
    expect(stripped[1].parts.map((p) => p.type)).toEqual(["text"]);
    expect(stripped[3].parts.map((p) => p.type)).toContain("reasoning");
  });

  it("drops a half-written reasoning part from an aborted stream", () => {
    const history = [
      user,
      assistant({ type: "reasoning", text: "half", state: "streaming" }),
    ];
    expect(stripStaleReasoning(history)[1].parts).toEqual([]);
  });
});
