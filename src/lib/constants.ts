import type { HttpMethod } from "@/types";

export const HTTP_METHODS: HttpMethod[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
];

export const METHOD_PALETTE: Record<
  HttpMethod,
  { r: number; g: number; b: number }
> = {
  GET: { r: 52, g: 211, b: 153 },
  POST: { r: 96, g: 165, b: 250 },
  PUT: { r: 251, g: 191, b: 36 },
  PATCH: { r: 192, g: 132, b: 252 },
  DELETE: { r: 248, g: 113, b: 113 },
  HEAD: { r: 34, g: 211, b: 238 },
  OPTIONS: { r: 244, g: 114, b: 182 },
};

/**
 * Light-theme text variants of `METHOD_PALETTE` (OKLCH L about 0.5, same hue).
 * The bright values stay as fills and for dark mode; these reach 4.5:1 on white.
 */
export const METHOD_TEXT_PALETTE: Record<
  HttpMethod,
  { r: number; g: number; b: number }
> = {
  GET: { r: 0, g: 120, b: 79 },
  POST: { r: 0, g: 95, b: 198 },
  PUT: { r: 148, g: 80, b: 0 },
  PATCH: { r: 119, g: 58, b: 193 },
  DELETE: { r: 194, g: 24, b: 29 },
  HEAD: { r: 0, g: 112, b: 131 },
  OPTIONS: { r: 181, g: 35, b: 110 },
};

export const METHOD_BADGE_CLASSES: Record<HttpMethod, string> = {
  GET: "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300",
  POST: "bg-blue-500/20 text-blue-800 dark:text-blue-300",
  PUT: "bg-amber-500/20 text-amber-800 dark:text-amber-300",
  PATCH: "bg-purple-500/20 text-purple-800 dark:text-purple-300",
  DELETE: "bg-red-500/20 text-red-800 dark:text-red-300",
  HEAD: "bg-cyan-500/20 text-cyan-800 dark:text-cyan-300",
  OPTIONS: "bg-pink-500/20 text-pink-800 dark:text-pink-300",
};

export const MAX_HISTORY_ENTRIES = 200;
export const MAX_RESPONSE_DISPLAY_BYTES = 10_485_760; // 10MB
export const MAX_PROXY_RESPONSE_BYTES = 52_428_800; // 50MB

/** Default HTTP request timeout when `timeoutMs` is unset on the tab/request. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/** Header names (case-insensitive) defaulting to masked value in the headers editor. */
export const SENSITIVE_HEADER_KEY_LOWERCASE = [
  "authorization",
  "x-api-key",
  "x-auth-token",
] as const;

export function isSensitiveHeaderKey(key: string): boolean {
  const k = key.trim().toLowerCase();
  return (SENSITIVE_HEADER_KEY_LOWERCASE as readonly string[]).includes(k);
}

export const IDB_DB_NAME = "requestly";

export const STANDARD_HEADERS = [
  "Accept",
  "Accept-Encoding",
  "Accept-Language",
  "Authorization",
  "Cache-Control",
  "Content-Type",
  "Content-Length",
  "Cookie",
  "Host",
  "If-Match",
  "If-None-Match",
  "Origin",
  "Referer",
  "User-Agent",
  "X-API-Key",
  "X-Auth-Token",
  "X-Forwarded-For",
  "X-Request-ID",
];

export const CONTENT_TYPES: Record<string, string> = {
  json: "application/json",
  xml: "application/xml",
  text: "text/plain",
  html: "text/html",
  urlencoded: "application/x-www-form-urlencoded",
};

/** Values align with `TabType` in `@/types`. */
export const TAB_TYPES = {
  HTTP: "http",
  GRAPHQL: "graphql",
  WEBSOCKET: "websocket",
  SOCKETIO: "socketio",
} as const;

export const MAX_WS_LOG_ENTRIES = 1000;

export const ACCENT_COLORS: {
  label: string;
  r: number;
  g: number;
  b: number;
  /** Light-theme text variant (4.5:1 on white); the bright rgb stays the fill. */
  text: { r: number; g: number; b: number };
}[] = [
  { label: "Emerald", r: 52, g: 211, b: 153, text: { r: 0, g: 120, b: 79 } },
  { label: "Blue", r: 96, g: 165, b: 250, text: { r: 0, g: 95, b: 198 } },
  { label: "Amber", r: 251, g: 191, b: 36, text: { r: 148, g: 80, b: 0 } },
  { label: "Purple", r: 192, g: 132, b: 252, text: { r: 119, g: 58, b: 193 } },
  { label: "Red", r: 248, g: 113, b: 113, text: { r: 194, g: 24, b: 29 } },
  { label: "Cyan", r: 34, g: 211, b: 238, text: { r: 0, g: 112, b: 131 } },
  { label: "Pink", r: 244, g: 114, b: 182, text: { r: 181, g: 35, b: 110 } },
];

/**
 * Canonical origin for absolute URLs (metadataBase, canonicals, sitemap, robots,
 * JSON-LD). Override with NEXT_PUBLIC_SITE_URL; a trailing slash is stripped so
 * callers can safely append "/path".
 */
const DEFAULT_SITE_URL = "https://relayrequest.dev";
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || DEFAULT_SITE_URL
).replace(/\/+$/, "");

export const SITE_TITLE = "Requestr: an API client with an AI built in";
export const SITE_DESCRIPTION =
  "Requestr is a browser API client with a built-in AI, Relay, that sends requests, reads responses and fixes errors. You don't install or sign up.";

/** Shown in place of a secret value anywhere it is displayed (tables, previews). */
export const SECRET_VALUE_MASK = "••••••••";
