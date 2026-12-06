import { describe, expect, it } from "vitest";
import {
  RELAY_DEFAULT_WIDTH_VW,
  clampRelayMaxSteps,
  RELAY_DAILY_MESSAGE_CAP,
  RELAY_DAILY_REQUEST_CAP,
  RELAY_DEFAULT_MAX_STEPS,
  RELAY_MAX_MAX_STEPS,
  RELAY_MIN_MAX_STEPS,
  RELAY_RATE_LIMIT_MAX,
  RELAY_REQUEST_RATE_MAX,
  relayDailyRequestCap,
  relayRequestRateMax,
  RELAY_MAX_THREADS,
  RELAY_MAX_WIDTH_CSS,
  RELAY_MAX_WIDTH_VW,
  RELAY_MIN_WIDTH_CSS,
  RELAY_MIN_WIDTH_PX,
  RELAY_MIN_WIDTH_VW,
  RELAY_MOBILE_BREAKPOINT_PX,
  RELAY_NEW_CHAT_SHORTCUTS,
  RELAY_SHORTCUTS,
  RELAY_STORAGE_KEYS,
  RELAY_WORKSPACE_ID,
} from "./constants";

describe("relay constants", () => {
  it("matches the FR-1/FR-2 dock sizing", () => {
    expect(RELAY_MIN_WIDTH_PX).toBe(320);
    expect(RELAY_MIN_WIDTH_VW).toBe(30);
    expect(RELAY_MAX_WIDTH_VW).toBe(40);
    expect(RELAY_DEFAULT_WIDTH_VW).toBe(30);
    expect(RELAY_MOBILE_BREAKPOINT_PX).toBe(768);
  });

  it("keeps the default share inside the min..max share", () => {
    expect(RELAY_DEFAULT_WIDTH_VW).toBeGreaterThanOrEqual(RELAY_MIN_WIDTH_VW);
    expect(RELAY_DEFAULT_WIDTH_VW).toBeLessThanOrEqual(RELAY_MAX_WIDTH_VW);
  });

  it("builds the CSS bounds from the numeric limits with shared px floor and vw fraction", () => {
    // min: max(320px, 30vw); max: max(320px, 40vw)
    // This literal string is used in both the dock CSS and the reserved gap; they must be identical.
    expect(RELAY_MIN_WIDTH_CSS).toBe("max(320px, 30vw)");
    expect(RELAY_MAX_WIDTH_CSS).toBe("max(320px, 40vw)");
  });

  it("namespaces storage keys with rq_relay_", () => {
    for (const key of Object.values(RELAY_STORAGE_KEYS)) {
      expect(key.startsWith("rq_relay_")).toBe(true);
    }
  });

  it("pins the workspace id and caps", () => {
    expect(RELAY_WORKSPACE_ID).toBe("local");
    expect(RELAY_MAX_THREADS).toBe(50);
    expect(RELAY_DEFAULT_MAX_STEPS).toBe(40);
  });

  it("binds Cmd+I on Mac and Ctrl+Shift+L elsewhere (FR-30)", () => {
    expect(RELAY_SHORTCUTS.mac).toEqual({
      key: "i",
      meta: true,
      ctrl: false,
      shift: false,
    });
    expect(RELAY_SHORTCUTS.other).toEqual({
      key: "l",
      meta: false,
      ctrl: true,
      shift: true,
    });
  });

  it("binds Cmd+Shift+O on Mac and Ctrl+Shift+O elsewhere for a new chat", () => {
    expect(RELAY_NEW_CHAT_SHORTCUTS.mac).toEqual({
      key: "o",
      meta: true,
      ctrl: false,
      shift: true,
    });
    expect(RELAY_NEW_CHAT_SHORTCUTS.other).toEqual({
      key: "o",
      meta: false,
      ctrl: true,
      shift: true,
    });
  });
});

describe("step cap setting", () => {
  it("pins the bounds and default", () => {
    expect([RELAY_MIN_MAX_STEPS, RELAY_DEFAULT_MAX_STEPS, RELAY_MAX_MAX_STEPS]).toEqual([10, 40, 100]);
  });

  it("clamps numbers and numeric strings, rounding to an integer", () => {
    expect(clampRelayMaxSteps(5)).toBe(RELAY_MIN_MAX_STEPS);
    expect(clampRelayMaxSteps(500)).toBe(RELAY_MAX_MAX_STEPS);
    expect(clampRelayMaxSteps("55")).toBe(55);
    expect(clampRelayMaxSteps(20.6)).toBe(21);
  });

  it("falls back to the default for anything that is not a finite number", () => {
    for (const bad of [undefined, null, "", "  ", "x", NaN, Infinity, {}, []]) {
      expect(clampRelayMaxSteps(bad)).toBe(RELAY_DEFAULT_MAX_STEPS);
    }
  });

  it("scales the request budgets from the effective value with fixed ratios", () => {
    expect(relayRequestRateMax(20)).toBe(RELAY_RATE_LIMIT_MAX * 20);
    expect(relayDailyRequestCap(20)).toBe(RELAY_DAILY_MESSAGE_CAP * 20);
    expect(relayRequestRateMax(RELAY_DEFAULT_MAX_STEPS)).toBe(RELAY_REQUEST_RATE_MAX);
    expect(relayDailyRequestCap(RELAY_DEFAULT_MAX_STEPS)).toBe(RELAY_DAILY_REQUEST_CAP);
  });
});
