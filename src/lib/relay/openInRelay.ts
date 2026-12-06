import type { PromptSegment } from "@/components/relay/editorTypes";
import { isRelayEnabled } from "@/lib/relay/flag";
import { type RelayChip, useRelayStore } from "@/stores/useRelayStore";
import type { HttpTab } from "@/types";

/** Longest prompt an entry point may pre-fill; the composer holds a human sentence, not instructions. */
export const RELAY_PROMPT_MAX_CHARS = 80;

/** Markers of internal instruction text that must never reach the composer. */
const INTERNAL_PROMPT_MARKERS = ["IMPORTANT:", "Requirements:", "\n"] as const;

/** The short human prompt each "Open in Relay" entry point pre-fills; the single source of truth. */
export const RELAY_ENTRY_PROMPTS = {
  suggestHeaders: "Suggest missing headers for this request",
  generateBody: "Generate a body for this request",
  buildRequest: "Build or modify this request…",
  writeScript: "Write a script for this request",
  suggestAssertions: "Suggest assertions for this response",
  summarizeResponse: "Summarize this response",
  explainError: "Explain this error response",
  responseJsonpath: "Write a JSONPath for this response",
  transformJsonpath: "Write a JSONPath for this data",
} as const;

export type RelayEntryId = keyof typeof RELAY_ENTRY_PROMPTS;

export type OpenInRelayOptions = {
  /** Which entry point is opening Relay; selects its prompt from the map. */
  entry: RelayEntryId;
  /** Context chips seeded alongside the prompt, as pills ahead of it. */
  context?: readonly RelayChip[];
  /**
   * Show the prompt as a hint after the pills instead of typing it in: the
   * composer opens with only the pills, so nothing the user clicks or types
   * can garble a prefilled sentence.
   */
  promptAsHint?: boolean;
};

/** True for a short, human prompt free of internal instruction text. */
export function isHumanPrompt(prompt: string): boolean {
  return (
    prompt.length > 0 &&
    prompt.length <= RELAY_PROMPT_MAX_CHARS &&
    !INTERNAL_PROMPT_MARKERS.some((marker) => prompt.includes(marker))
  );
}

/** The chip for an HTTP tab: its saved request, or the tab itself while it is unsaved. */
export function requestChip(tab: HttpTab): RelayChip {
  return tab.requestId
    ? { kind: "request", id: tab.requestId, label: tab.name }
    : { kind: "tab", id: tab.tabId, label: tab.name };
}

/**
 * The pills first, then the prompt. A hint passes an empty prompt, which still
 * leaves the space after the pills so typed text never glues onto a pill label.
 */
function draftSegments(
  prompt: string,
  context: readonly RelayChip[],
): PromptSegment[] {
  const pills = context.map(
    (chip): PromptSegment => ({ type: "attachment", chip }),
  );
  const text = context.length > 0 ? ` ${prompt}` : prompt;
  return [...pills, { type: "text", text }];
}

/**
 * Opens the dock with the composer pre-filled and the entry point's context
 * as pills. A no-op when Relay is off by flag (FR-80) or by the user's setting (FR-81).
 */
export function openInRelay({
  entry,
  context = [],
  promptAsHint = false,
}: OpenInRelayOptions): void {
  const prompt: string = RELAY_ENTRY_PROMPTS[entry];
  if (!isHumanPrompt(prompt)) return;
  if (!isRelayEnabled() || !useRelayStore.getState().enabled) return;
  // A hint needs pills to sit after; without context the prompt is typed in as usual.
  const asHint = promptAsHint && context.length > 0;
  useRelayStore.getState().openWithDraft({
    segments: draftSegments(asHint ? "" : prompt, context),
    hint: asHint ? prompt : null,
  });
}
