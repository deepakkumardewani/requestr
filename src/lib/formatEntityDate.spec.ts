import { describe, expect, it } from "vitest";
import {
  ABSOLUTE_DATE_TIME_FORMAT,
  clampToNow,
  isValidTimestamp,
  MAX_FUTURE_SKEW_MS,
} from "./formatEntityDate";

const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);
const MINUTE = 60_000;

describe("isValidTimestamp", () => {
  it.each([
    ["undefined", undefined],
    ["null", null],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["zero", 0],
    ["negative", -5],
    ["far future", NOW + MAX_FUTURE_SKEW_MS + 1],
  ])("rejects %s", (_label, value) => {
    expect(isValidTimestamp(value, NOW)).toBe(false);
  });

  it("accepts a past timestamp", () => {
    expect(isValidTimestamp(NOW - 1000, NOW)).toBe(true);
  });

  it("accepts a few minutes of future clock skew", () => {
    expect(isValidTimestamp(NOW + 3 * MINUTE, NOW)).toBe(true);
  });

  it("accepts exactly the maximum skew", () => {
    expect(isValidTimestamp(NOW + MAX_FUTURE_SKEW_MS, NOW)).toBe(true);
  });
});

describe("clampToNow", () => {
  it("pulls a small future skew back to now", () => {
    expect(clampToNow(NOW + 3 * MINUTE, NOW)).toBe(NOW);
  });

  it("leaves a past timestamp untouched", () => {
    expect(clampToNow(NOW - MINUTE, NOW)).toBe(NOW - MINUTE);
  });
});

describe("ABSOLUTE_DATE_TIME_FORMAT", () => {
  it("is accepted by Intl.DateTimeFormat", () => {
    expect(() =>
      new Intl.DateTimeFormat("en", ABSOLUTE_DATE_TIME_FORMAT).format(NOW),
    ).not.toThrow();
  });
});
