import type { AuthConfig, KVPair, RequestModel } from "@/types";

const AUTHORIZATION_HEADER = "authorization";
/** A leading auth scheme in an extracted value, so `Bearer ` is never doubled. */
const BEARER_SCHEME_PREFIX = /^bearer\s+/i;

/** Lower-cased name of the header the request's own auth writes on send, or null. */
export function authHeaderName(auth: AuthConfig): string | null {
  if (auth.type === "bearer" || auth.type === "basic") {
    return AUTHORIZATION_HEADER;
  }
  if (auth.type === "api-key" && auth.addTo === "header" && auth.key) {
    return auth.key.toLowerCase();
  }
  return null;
}

function upsertHeader(headers: KVPair[], key: string, value: string): void {
  // HTTP header names are case-insensitive, so `authorization` updates `Authorization`.
  const existing = headers.find(
    (header) => header.key.toLowerCase() === key.toLowerCase(),
  );
  if (existing) {
    existing.value = value;
    existing.enabled = true;
    return;
  }
  headers.push({ id: crypto.randomUUID(), key, value, enabled: true });
}

/**
 * The run-time value the injection carries, written as the request's auth
 * credential. Returns the new auth, or null when the auth cannot hold a bare
 * value (Basic is `user:password`), in which case the header is sent verbatim.
 */
function authWithInjectedCredential(
  auth: AuthConfig,
  value: string,
): AuthConfig | null {
  if (auth.type === "bearer") {
    return { ...auth, token: value.replace(BEARER_SCHEME_PREFIX, "") };
  }
  if (auth.type === "api-key") {
    return { ...auth, value };
  }
  return null;
}

/**
 * Applies a header injection to `request` (mutates it; callers pass a clone).
 *
 * Precedence rule: a chain injection into the header the request's own auth
 * writes (Authorization for Bearer/Basic, the key name for API-key-in-header)
 * WINS for that run. Saved auth is a static default; the injection is explicit
 * per-run data flow, and before this rule the auth tab silently overwrote it.
 * - Bearer: the value becomes the token, sent as `Bearer <value>`.
 * - API key in header: the value becomes the key's value.
 * - Basic: auth is dropped for the run and the header is sent exactly as injected.
 * Any other header is added or updated as given.
 */
export function injectHeader(
  request: RequestModel,
  key: string,
  value: string,
): void {
  if (authHeaderName(request.auth) !== key.toLowerCase()) {
    upsertHeader(request.headers, key, value);
    return;
  }
  const nextAuth = authWithInjectedCredential(request.auth, value);
  if (nextAuth) {
    request.auth = nextAuth;
    return;
  }
  request.auth = { type: "none" };
  upsertHeader(request.headers, key, value);
}

/**
 * The header line an injection produces on the wire, for the edge preview.
 * Bearer auth wraps the injected value, so the preview shows `Bearer <value>`.
 */
export function previewInjectedHeader(
  auth: AuthConfig | undefined,
  key: string,
  value: string,
): string {
  const wrapsInBearer =
    auth?.type === "bearer" && authHeaderName(auth) === key.toLowerCase();
  return `${key}: ${wrapsInBearer ? `Bearer ${value}` : value}`;
}
