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
  relayProviderOptions,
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

  it("enables thinking with high reasoning effort, and nothing else", () => {
    expect(relayProviderOptions).toEqual({
      deepseek: { thinking: { type: "enabled" }, reasoningEffort: "high" },
    });
  });

  it("passes no temperature or penalties", () => {
    const serialized = JSON.stringify(relayProviderOptions).toLowerCase();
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
