import type { ContextChipKind } from "./chips";
import type { CapabilityTopic } from "./tools/schemas";

/** Dock width bounds (RP-110): 30vw..40vw of the viewport, never below the px floor. */
export const RELAY_MIN_WIDTH_PX = 320;
export const RELAY_MIN_WIDTH_VW = 30;
export const RELAY_DEFAULT_WIDTH_VW = 30;
export const RELAY_MAX_WIDTH_VW = 40;
/** CSS bounds shared by the dock style and the reserved page gap; `min-width` wins over `max-width`, so the floor holds on small viewports. */
export const RELAY_MIN_WIDTH_CSS = `max(${RELAY_MIN_WIDTH_PX}px, ${RELAY_MIN_WIDTH_VW}vw)`;
export const RELAY_MAX_WIDTH_CSS = `max(${RELAY_MIN_WIDTH_PX}px, ${RELAY_MAX_WIDTH_VW}vw)`;
/** Width change per Arrow key press on the resize handle. */
export const RELAY_KEY_RESIZE_STEP_PX = 16;
/** Pointer hit area of the resize handle. */
export const RELAY_RESIZE_HANDLE_HIT_PX = 8;

/** Below this viewport width the dock renders as a full-height sheet (FR-2). */
export const RELAY_MOBILE_BREAKPOINT_PX = 768;
/** Minimum touch target size on the sheet layout. */
export const RELAY_MIN_TOUCH_TARGET_PX = 44;
/** Inline style that enlarges a control to the touch minimum on both axes. */
export const RELAY_TOUCH_TARGET_STYLE = {
  minWidth: RELAY_MIN_TOUCH_TARGET_PX,
  minHeight: RELAY_MIN_TOUCH_TARGET_PX,
} as const;

/** Enlarges an entry-point button to the 44px touch minimum below the `md` breakpoint. */
export const RELAY_ENTRY_TOUCH_CLASS = "max-md:min-h-11 max-md:min-w-11";

/** Enlarges an in-conversation control to the 44px touch minimum on coarse pointers. */
export const RELAY_COARSE_TOUCH_CLASS =
  "pointer-coarse:min-h-11 pointer-coarse:min-w-11";

/** Dock slide durations (ms): open is slower than close. */
export const RELAY_OPEN_DURATION_MS = 200;
export const RELAY_CLOSE_DURATION_MS = 140;

export const RELAY_STORAGE_KEYS = {
  open: "rq_relay_open",
  width: "rq_relay_width",
  activeThread: "rq_relay_active_thread",
  enabled: "rq_relay_enabled",
  onboarded: "rq_relay_onboarded",
  recent: "rq_relay_recent",
  permission: "rq_relay_permission_mode",
} as const;

/** No workspace entity exists yet (SPIKE C), so every thread belongs to one. */
export const RELAY_WORKSPACE_ID = "local";

/** Threads kept per workspace before the oldest is pruned (FR-14). */
export const RELAY_MAX_THREADS = 50;
/** Quiet period before a finished turn is written to IndexedDB. */
export const RELAY_THREAD_SAVE_DEBOUNCE_MS = 300;
/** Longest wait between mid-stream saves of the reply being written (HH-M21). */
export const RELAY_PARTIAL_SAVE_MS = 2000;
/** Consecutive failed saves of one thread before the UI says it is not saved. */
export const RELAY_SAVE_FAILURE_LIMIT = 3;
/** Wait before a failed save is tried again. */
export const RELAY_SAVE_RETRY_MS = 1000;
/** Longest auto-generated thread title (first ask), in characters. */
export const RELAY_THREAD_TITLE_MAX_CHARS = 60;
/** How long the Undo action stays on the "thread deleted" toast (FR-11). */
export const RELAY_UNDO_TOAST_MS = 5_000;

/** Horizontal padding of the dock header (Tailwind `px-3`); the overlay aligns to the panel edge by offsetting it. */
export const RELAY_HEADER_PADDING_X_PX = 12;
/**
 * Space left on each side of the floating list at the narrowest dock. The list
 * is `w-76` (19rem), which is the 320px minimum dock minus twice this inset; a
 * full-width list would overflow by a pixel and make the popover flip sides.
 */
export const RELAY_THREAD_OVERLAY_INSET_PX = 8;
/** Gap between the header trigger and the floating conversation list. */
export const RELAY_THREAD_OVERLAY_SIDE_OFFSET_PX = 6;

/** Tool-call steps allowed in one user turn (FR-21). Parallel calls in one step count once. */
export const RELAY_DEFAULT_MAX_STEPS = 40;
/** Bounds of the user's step setting; the server clamps to them and never trusts the client. */
export const RELAY_MIN_MAX_STEPS = 10;
export const RELAY_MAX_MAX_STEPS = 100;
/** Carries the client's step setting so the guard can size the budgets before the body is read. */
export const RELAY_MAX_STEPS_HEADER = "x-relay-max-steps";

/**
 * Wall-clock limit for one user turn, enforced on the client: `maxDuration`
 * only bounds a single server step, and every step is its own request.
 */
export const RELAY_TURN_MAX_MS = 180_000;

export const MS_PER_SECOND = 1000;

/** Opaque answer-quality presets; the server alone maps them to a model and options. */
export const RELAY_PRESETS = ["fast", "balanced", "deep"] as const;
export type RelayPreset = (typeof RELAY_PRESETS)[number];
export const RELAY_DEFAULT_PRESET: RelayPreset = "balanced";
/** Carries the preset the turn was pinned to; unknown values fall back to the default server-side. */
export const RELAY_PRESET_HEADER = "x-relay-preset";

/** The preset in force: a known key, or the default for anything else. */
export function parseRelayPreset(value: unknown): RelayPreset {
  return (
    RELAY_PRESETS.find((preset) => preset === value) ?? RELAY_DEFAULT_PRESET
  );
}

/** The step cap in force: an integer in range, or the default for anything else. */
export function clampRelayMaxSteps(value: unknown): number {
  const parsed =
    typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isFinite(parsed)) {
    return RELAY_DEFAULT_MAX_STEPS;
  }
  return Math.min(
    RELAY_MAX_MAX_STEPS,
    Math.max(RELAY_MIN_MAX_STEPS, Math.round(parsed)),
  );
}

/** Newest tool results of the current turn sent in full; older ones become stubs (HH-M26). */
export const RELAY_KEEP_TOOL_RESULTS = 6;

/** Tool group each attached item kind enables for its turn (HH-M03). */
export const ATTACHMENT_KIND_TOPICS = {
  tab: "write",
  request: "write",
  chain: "write",
  environment: "write",
  collection: "organize",
} as const satisfies Record<ContextChipKind, CapabilityTopic>;

/** Message metadata key carrying the slash command a user message started with. */
export const SLASH_METADATA_KEY = "slashCommand";

/** Lists longer than this are virtualized; shorter ones render in full (FR-11, NFR-1). */
export const RELAY_VIRTUALIZE_THRESHOLD = 50;

/** Requests listed from an attached collection; the rest is summarised as a count (FR-127). */
export const RELAY_COLLECTION_ITEM_CAP = 50;

/** Most recent WebSocket / Socket.IO messages that reach the model (FR-144). */
export const RELAY_MESSAGE_LOG_CAP = 20;

/** Soft cap on user messages per session per day (NFR-4). */
export const RELAY_DAILY_MESSAGE_CAP = 300;
export const RELAY_DAILY_WINDOW_SEC = 86_400;

/** User turns allowed per key within one burst window (FR-72). */
export const RELAY_RATE_LIMIT_MAX = 30;
export const RELAY_RATE_LIMIT_WINDOW_SEC = 600;

/**
 * Every model request (a turn plus its tool round trips) is metered by IP,
 * since a client controls how many round trips it sends. Sized so a full turn
 * of `maxSteps` steps fits inside the per-turn budgets. Pass the clamped value.
 */
export function relayRequestRateMax(maxSteps: number): number {
  return RELAY_RATE_LIMIT_MAX * maxSteps;
}
export function relayDailyRequestCap(maxSteps: number): number {
  return RELAY_DAILY_MESSAGE_CAP * maxSteps;
}
export const RELAY_REQUEST_RATE_MAX = relayRequestRateMax(
  RELAY_DEFAULT_MAX_STEPS,
);
export const RELAY_DAILY_REQUEST_CAP = relayDailyRequestCap(
  RELAY_DEFAULT_MAX_STEPS,
);

/** Output cap for one inline AI action (`/api/ai`); thinking is off there. */
export const AI_MAX_OUTPUT_TOKENS = 4000;

/** Output cap for one Relay chat step; thinking tokens count toward it, so it is generous. */
export const RELAY_MAX_OUTPUT_TOKENS = 16_000;

/** Bounds the in-memory counter so spoofed keys cannot grow it without limit. */
export const RELAY_MAX_RATE_KEYS = 10_000;
/** Longest header-derived value kept in a counter key. */
export const RELAY_MAX_SCOPE_CHARS = 128;

/** Key chord that toggles the dock; compared against a KeyboardEvent. */
export type RelayShortcutChord = {
  /** Lowercase `KeyboardEvent.key`. */
  key: string;
  meta: boolean;
  ctrl: boolean;
  shift: boolean;
};

/**
 * Cmd+I on Mac; Ctrl+Shift+L elsewhere because Ctrl+I is already Import
 * collection (FR-30). Both are consumed inside CodeMirror, which is accepted.
 */
export const RELAY_SHORTCUTS = {
  mac: { key: "i", meta: true, ctrl: false, shift: false },
  other: { key: "l", meta: false, ctrl: true, shift: true },
} as const satisfies Record<string, RelayShortcutChord>;

/**
 * Starts a fresh chat. Shift+Mod+O is only a Library shortcut in Firefox, so
 * the toolbar button stays the guaranteed path there (RP-106).
 */
export const RELAY_NEW_CHAT_SHORTCUTS = {
  mac: { key: "o", meta: true, ctrl: false, shift: true },
  other: { key: "o", meta: false, ctrl: true, shift: true },
} as const satisfies Record<string, RelayShortcutChord>;

/** Chat endpoint and the header carrying the anonymous user id (FR-72). */
export const RELAY_CHAT_API = "/api/relay/chat";
export const RELAY_USER_HEADER = "x-relay-user";

/** Recently attached items remembered for the launcher (RP-215). */
export const RELAY_RECENTS_CAP = 5;

/** Composer textarea starts at this many rows and grows with its content. */
export const RELAY_COMPOSER_MIN_ROWS = 2;
/** The composer textarea stops growing here and scrolls instead. */
export const RELAY_COMPOSER_MAX_HEIGHT_PX = 160;
/** Tallest the inline `@` mention menu gets before its list scrolls. */
export const RELAY_MENTION_MAX_HEIGHT_PX = 288;
/** Tallest the grouped `/` slash menu gets before its list scrolls. */
export const RELAY_SLASH_MENU_MAX_HEIGHT_PX = 320;

/** Two lines (name and detail) per row in the workspace item lists. */
export const RELAY_PICKER_ROW_HEIGHT_PX = 44;
/** Rows rendered beyond the visible window of a virtualized item list. */
export const RELAY_PICKER_OVERSCAN_ROWS = 4;

/** Slash commands surfaced in the `+` launcher's Actions section, in display order (RP-215). */
export const LAUNCHER_ACTION_IDS = [
  "explain",
  "run",
  "fix",
  "new",
  "tests",
  "import",
] as const;
/** Tallest the launcher's scrolling list gets before it scrolls. */
export const RELAY_LAUNCHER_LIST_MAX_HEIGHT_PX = 360;
/** The text that pre-fills the composer for the Paste cURL row. */
export const RELAY_IMPORT_PREFILL = "/import ";

/** Grok speech-to-text (STT-01). */
export const GROK_STT_URL = "https://api.x.ai/v1/stt";
export const GROK_STT_MODEL = "grok-voice-transcribe-2.0";
/** Largest WAV the route accepts (8 MB). */
export const STT_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
/** Languages Grok can apply text formatting to (STT-01). */
export const STT_FORMAT_LANGUAGES = [
  "ar",
  "zh",
  "en",
  "fr",
  "de",
  "ja",
  "pt",
  "ru",
  "es",
  "sv",
  "vi",
] as const;

/** Recording limits and meter cadence for Grok dictation (STT-03, STT-07). */
export const STT_MAX_RECORDING_MS = 120_000;
export const STT_MIN_RECORDING_MS = 500;
export const STT_LEVEL_UPDATE_MS = 100;
export const STT_LEVEL_BARS = 5;
/** Sample rate and AudioWorklet module the WAV capture uses (STT-03). */
export const STT_SAMPLE_RATE = 16_000;
export const STT_WORKLET_URL = "/relay-stt-worklet.js";
export const STT_WORKLET_NAME = "relay-stt-capture";

/**
 * Most `send_request` calls one user turn may make, however they are issued.
 * Bounds fan-out and rate-limit exposure in code, whatever the prompt says.
 */
export const RELAY_MAX_SENDS_PER_TURN = 3;

/** Most requests one `import_collection` may add; above it the user is pointed to Sidebar > Import. */
export const RELAY_IMPORT_MAX_REQUESTS = 300;

/** Largest pasted spec `import_collection` will parse from a chat message. */
export const RELAY_IMPORT_MAX_MESSAGE_BYTES = 500_000;
