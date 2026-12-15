/**
 * Shared helpers for showing entity timestamps (chains, collections, requests).
 * Pure: locale and timezone are applied by callers via next-intl
 * `useFormatter().dateTime(ts, ABSOLUTE_DATE_TIME_FORMAT)`.
 */

/** Largest forward clock skew still treated as "now" instead of invalid. */
export const MAX_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;

/** Single source for exact date-time text (tooltips) across the app. */
export const ABSOLUTE_DATE_TIME_FORMAT = {
  dateStyle: "medium",
  timeStyle: "medium",
} as const satisfies Intl.DateTimeFormatOptions;

/** True for a finite epoch-ms value > 0 that is not implausibly far in the future. */
export function isValidTimestamp(
  ts: number | null | undefined,
  now: number,
): ts is number {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return false;
  return ts - now <= MAX_FUTURE_SKEW_MS;
}

/** Pulls a small future skew back to `now` so relative text never says "in 3 minutes". */
export function clampToNow(ts: number, now: number): number {
  return Math.min(ts, now);
}
