"use client";

import { create } from "zustand";
import { RELAY_DEFAULT_PRESET, type RelayPreset } from "@/lib/relay/constants";

/**
 * Where the turn in flight is. `stopped` is entered only by the Stop button
 * and left only by a new send or a Retry/Regenerate, so a late tool result can
 * never restart a turn the user ended.
 */
export const TURN_PHASES = [
  "idle",
  "streaming",
  "awaiting-user",
  "running-tools",
  "stopped",
  "capped",
  "errored",
] as const;

export type TurnPhase = (typeof TURN_PHASES)[number];

const LEGAL_TRANSITIONS: Readonly<Record<TurnPhase, readonly TurnPhase[]>> = {
  // A batched render can show a settled chat without ever showing it streaming.
  idle: [
    "streaming",
    "awaiting-user",
    "running-tools",
    "capped",
    "errored",
    "stopped",
  ],
  streaming: [
    "idle",
    "awaiting-user",
    "running-tools",
    "stopped",
    "capped",
    "errored",
  ],
  "awaiting-user": ["streaming", "running-tools", "idle", "stopped", "errored"],
  "running-tools": [
    "streaming",
    "awaiting-user",
    "idle",
    "stopped",
    "capped",
    "errored",
  ],
  stopped: ["streaming"],
  capped: ["streaming", "idle", "stopped"],
  errored: ["streaming", "idle", "stopped"],
};

/** Phases where the model or a tool is working; waiting on the user is not. */
export const WORKING_PHASES: ReadonlySet<TurnPhase> = new Set([
  "streaming",
  "running-tools",
]);

export function isLegalTransition(from: TurnPhase, to: TurnPhase): boolean {
  return LEGAL_TRANSITIONS[from].includes(to);
}

/** A turn change the user is being asked about before the turn is cut (Regenerate, Edit & resend). */
export type KeepUndoRequest = {
  /** The turn whose applied changes are at stake. */
  turnId: string;
  changeIds: readonly string[];
  /**
   * Called once the user chose. `kept` lists the changes that stay applied;
   * `null` means the user backed out and nothing is cut.
   */
  resolve: (kept: readonly string[] | null) => void;
};

type TurnState = {
  phase: TurnPhase;
  keepUndoRequest: KeepUndoRequest | null;
  /** The preset the turn in flight started with; every step of the turn sends it, so a mid-turn change waits for the next turn. */
  pinnedPreset: RelayPreset;
  /** When the turn in flight began; the wall-clock limit counts from here. */
  turnStartedAt: number | null;
  /** When the turn began waiting on the user; that wait does not count against the limit. */
  waitingSince: number | null;
  /** Elapsed time when the turn was stopped for exceeding the limit; null otherwise. */
  timedOutAfterMs: number | null;
};

type TurnActions = {
  /** Moves to `to` when the transition is legal; an illegal one is refused and logged. */
  transition: (to: TurnPhase, reason?: string) => boolean;
  /** Back to idle without a transition, for a thread switch that discards the turn. */
  reset: () => void;
  requestKeepUndo: (request: KeepUndoRequest) => void;
  clearKeepUndo: () => void;
  pinPreset: (preset: RelayPreset) => void;
  startClock: (now?: number) => void;
  /** Records that the turn hit the wall-clock limit after `elapsedMs`. */
  expireTurn: (elapsedMs: number) => void;
};

/** Pushes the turn start forward by the time spent waiting on the user. */
function shiftClockForWait(
  state: Pick<TurnState, "turnStartedAt" | "waitingSince">,
  from: TurnPhase,
  to: TurnPhase,
): Pick<TurnState, "turnStartedAt" | "waitingSince"> {
  const { turnStartedAt, waitingSince } = state;
  const now = Date.now();
  if (to === "awaiting-user") return { turnStartedAt, waitingSince: now };
  if (from !== "awaiting-user" || waitingSince === null) {
    return { turnStartedAt, waitingSince };
  }
  const shifted =
    turnStartedAt === null ? null : turnStartedAt + (now - waitingSince);
  return { turnStartedAt: shifted, waitingSince: null };
}

export const useRelayTurnStore = create<TurnState & TurnActions>(
  (set, get) => ({
    phase: "idle",
    keepUndoRequest: null,
    pinnedPreset: RELAY_DEFAULT_PRESET,
    turnStartedAt: null,
    waitingSince: null,
    timedOutAfterMs: null,

    transition(to, reason) {
      const from = get().phase;
      if (from === to) return true;
      if (!isLegalTransition(from, to)) {
        console.warn("[relay] illegal turn transition refused", {
          from,
          to,
          reason,
        });
        return false;
      }
      set((state) => ({ phase: to, ...shiftClockForWait(state, from, to) }));
      return true;
    },

    reset() {
      set({
        phase: "idle",
        keepUndoRequest: null,
        turnStartedAt: null,
        waitingSince: null,
        timedOutAfterMs: null,
      });
    },

    requestKeepUndo(request) {
      set({ keepUndoRequest: request });
    },

    clearKeepUndo() {
      set({ keepUndoRequest: null });
    },

    pinPreset(preset) {
      set({ pinnedPreset: preset });
    },

    startClock(now = Date.now()) {
      set({ turnStartedAt: now, waitingSince: null, timedOutAfterMs: null });
    },

    expireTurn(elapsedMs) {
      set({ timedOutAfterMs: elapsedMs });
    },
  }),
);
