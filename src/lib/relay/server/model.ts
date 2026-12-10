import { createDeepSeek } from "@ai-sdk/deepseek";
import type { LanguageModel } from "ai";
import { RelayError } from "@/lib/relay/errors";

/** The only place the model name lives (FR-24, FR-63). Thinking is a request parameter, not a model id. */
export const RELAY_MODEL_ID = "deepseek-v4-pro";

/**
 * Thinking is on and its text is streamed to the client. No temperature or
 * penalties: the API ignores them in thinking mode.
 */
export const relayProviderOptions = {
  deepseek: { thinking: { type: "enabled" }, reasoningEffort: "high" },
} as const;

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
