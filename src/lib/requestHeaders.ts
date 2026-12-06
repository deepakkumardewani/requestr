import type { AuthConfig, BodyConfig, HttpMethod, KVPair } from "@/types";

export type ResolvedRequest = {
  method: HttpMethod;
  url: string;
  headers: KVPair[];
  body: BodyConfig;
  auth: AuthConfig;
  sslVerify?: boolean;
  followRedirects?: boolean;
  timeoutMs?: number;
};

export const AUTHORIZATION_HEADER = "Authorization";
const CONTENT_TYPE_HEADER = "Content-Type";

const BODY_CONTENT_TYPES: Partial<Record<BodyConfig["type"], string>> = {
  json: "application/json",
  xml: "application/xml",
  urlencoded: "application/x-www-form-urlencoded",
};

/**
 * Header precedence rule (shared by manual Send, Relay, chains, codegen and cURL):
 * an explicit, enabled header row beats the auth tab when both target the same
 * header name (case-insensitive). The row is the more specific, per-request
 * intent; the auth tab is a reusable default. Sending both would put two
 * conflicting credentials on the wire. This mirrors the chain rule
 * (EXTRACT_AUTH_PRECEDENCE): explicit per-request data beats saved auth.
 */
export const HEADER_ROW_PRECEDENCE =
  "An enabled header row overrides the auth tab when both set the same header (e.g. Authorization); the auth header is then not sent.";

/** The header name the auth config writes, or null when it writes none. */
export function authHeaderName(auth: AuthConfig): string | null {
  if (auth.type === "bearer" || auth.type === "basic") {
    return AUTHORIZATION_HEADER;
  }
  if (auth.type === "api-key" && auth.addTo === "header" && auth.key) {
    return auth.key;
  }
  return null;
}

/** The (name, value) pair the auth config writes, or null. */
export function authHeaderEntry(auth: AuthConfig): [string, string] | null {
  const name = authHeaderName(auth);
  if (!name) return null;
  if (auth.type === "bearer") return [name, `Bearer ${auth.token}`];
  if (auth.type === "basic") {
    return [name, `Basic ${btoa(`${auth.username}:${auth.password}`)}`];
  }
  return auth.type === "api-key" ? [name, auth.value] : null;
}

function hasEnabledRow(headers: readonly KVPair[], name: string): boolean {
  const target = name.toLowerCase();
  return headers.some(
    (h) => h.enabled && h.key && h.key.toLowerCase() === target,
  );
}

type HeaderSource = { auth: AuthConfig; headers: readonly KVPair[] };

/** True when an enabled header row supersedes the auth tab's header. */
export function isAuthHeaderOverridden(request: HeaderSource): boolean {
  const name = authHeaderName(request.auth);
  return name !== null && hasEnabledRow(request.headers, name);
}

/** The exact header map sent on the wire: enabled rows, then auth (unless overridden), then body Content-Type. */
export function buildHeaders(
  request: HeaderSource & { body: BodyConfig },
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const h of request.headers) {
    if (h.enabled && h.key) headers[h.key] = h.value;
  }

  const auth = authHeaderEntry(request.auth);
  if (auth && !isAuthHeaderOverridden(request)) headers[auth[0]] = auth[1];

  const contentType = BODY_CONTENT_TYPES[request.body.type];
  if (contentType && !hasEnabledRow(request.headers, CONTENT_TYPE_HEADER)) {
    headers[CONTENT_TYPE_HEADER] = contentType;
  }
  return headers;
}
