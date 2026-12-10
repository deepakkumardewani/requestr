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
