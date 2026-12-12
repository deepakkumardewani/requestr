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

const THINKING_DISABLED: SharedV3ProviderOptions = {
  deepseek: { thinking: { type: "disabled" } },
};

/** The slice of a UI message the thinking policy reads. */
export type PolicyMessage = {
  role: string;
  parts: { type: string; state?: string; text?: string; output?: unknown }[];
};

const STEP_START_PART = "step-start";
const REASONING_PART = "reasoning";
const TOOL_PART_PREFIXES = ["tool-", "dynamic-tool"];

function isToolPart(part: PolicyMessage["parts"][number]): boolean {
  return TOOL_PART_PREFIXES.some((prefix) => part.type.startsWith(prefix));
}

function lastUserIndex(messages: PolicyMessage[]): number {
  return messages.findLastIndex((message) => message.role === "user");
}

function toolFailed(part: PolicyMessage["parts"][number]): boolean {
  if (part.state === "output-error") return true;
  const output = part.output as { ok?: unknown } | null | undefined;
  return output?.ok === false;
}

/** Splits an assistant message's parts into model steps at each `step-start`. */
function stepsOf(message: PolicyMessage): PolicyMessage["parts"][] {
  const steps: PolicyMessage["parts"][] = [[]];
  for (const part of message.parts) {
    if (part.type === STEP_START_PART) steps.push([]);
    else steps.at(-1)?.push(part);
  }
  return steps.filter((step) => step.length > 0);
}

/**
 * Re-enabling thinking is rejected with a 400 when an earlier tool-calling
 * step of the same turn was sent without `reasoning_content` (F6.1 evidence),
 * so it is only safe when every such step carries reasoning.
 */
function turnCarriesReasoning(messages: PolicyMessage[]): boolean {
  return messages
    .slice(lastUserIndex(messages) + 1)
    .flatMap(stepsOf)
    .filter((step) => step.some(isToolPart))
    .every((step) =>
      step.some((part) => part.type === REASONING_PART && Boolean(part.text)),
    );
}

/** Tool parts of the newest step, the ones the model is about to read. */
function newestStepToolParts(
  messages: PolicyMessage[],
): PolicyMessage["parts"] {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return [];
  return (stepsOf(last).at(-1) ?? []).filter(isToolPart);
}

/**
 * Thinking per request. Tools run in the browser, so every step is its own
 * POST and the policy reads the incoming messages: a user message ends the
 * history -> planning step, the preset's thinking; tool results all ok ->
 * follow-up step, disabled; a failed result -> thinking again, if the API
 * would accept it. Fast never thinks. F6.1 showed enabled -> disabled
 * mid-turn is accepted; disabled -> enabled needs reasoning on every earlier
 * tool step.
 */
export function thinkingForRequest(
  messages: PolicyMessage[],
  presetName: unknown,
): SharedV3ProviderOptions {
  const preset = parseRelayPreset(presetName);
  const planned = PRESET_CONFIGS[preset].providerOptions;
  if (preset === "fast" || messages.at(-1)?.role === "user") return planned;
  const failed = newestStepToolParts(messages).some(toolFailed);
  return failed && turnCarriesReasoning(messages) ? planned : THINKING_DISABLED;
}

/**
 * Reasoning is only replayed for the current turn: earlier turns' reasoning is
 * dropped (F6.1: accepted by the API, fewer prompt tokens), and so is a
 * reasoning part an aborted stream left half-written.
 */
export function stripStaleReasoning<T extends PolicyMessage>(
  messages: T[],
): T[] {
  const turnStart = lastUserIndex(messages);
  return messages.map((message, index) => ({
    ...message,
    parts: message.parts.filter(
      (part) =>
        part.type !== REASONING_PART ||
        (index > turnStart && part.state !== "streaming"),
    ),
  }));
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
