import { createDeepSeek } from "@ai-sdk/deepseek";
import type { SharedV3ProviderOptions } from "@ai-sdk/provider";
import type { LanguageModel } from "ai";
import { parseRelayPreset, type RelayPreset } from "@/lib/relay/constants";
import { RelayError } from "@/lib/relay/errors";

/** The only place the model name lives (FR-24, FR-63). Thinking is a request parameter, not a model id. */
export const RELAY_MODEL_ID = "deepseek-v4-pro";

/** Cheaper model for the Fast preset; the provider lists it as `deepseek-flash`. */
export const RELAY_FAST_MODEL_ID = "deepseek-flash";

type PresetConfig = {
  modelId: string;
  providerOptions: SharedV3ProviderOptions;
};

/**
 * The only preset-to-model map. Provider docs: low -> low, medium/xhigh -> high,
 * max -> max. No temperature or penalties: the API ignores them in thinking mode.
 */
const PRESET_CONFIGS: Record<RelayPreset, PresetConfig> = {
  fast: {
    modelId: RELAY_FAST_MODEL_ID,
    providerOptions: { deepseek: { thinking: { type: "disabled" } } },
  },
  balanced: {
    modelId: RELAY_MODEL_ID,
    providerOptions: {
      deepseek: { thinking: { type: "enabled" }, reasoningEffort: "low" },
    },
  },
  deep: {
    modelId: RELAY_MODEL_ID,
    providerOptions: {
      deepseek: { thinking: { type: "enabled" }, reasoningEffort: "high" },
    },
  },
};

/** Model and options for a preset; anything unrecognised gets the default. */
export function relayPresetConfig(preset: unknown): PresetConfig {
  return PRESET_CONFIGS[parseRelayPreset(preset)];
}

/** Inline AI actions (`/api/ai`) need a short answer, not a thought-through one. */
export const inlineProviderOptions = {
  deepseek: { thinking: { type: "disabled" } },
} as const;

/** Legacy env name is honoured here and nowhere else (FR-63). */
export function getRelayApiKey(): string | undefined {
  return process.env.RELAY_API_KEY || process.env.DEEPSEEK_API_KEY || undefined;
}

export function isRelayConfigured(): boolean {
  return getRelayApiKey() !== undefined;
}

/** Throws `RelayError("not_configured")` when no key is set. */
export function getRelayModel(modelId: string = RELAY_MODEL_ID): LanguageModel {
  const apiKey = getRelayApiKey();
  if (!apiKey) {
    throw new RelayError({ code: "not_configured" });
  }
  return createDeepSeek({ apiKey })(modelId);
}
