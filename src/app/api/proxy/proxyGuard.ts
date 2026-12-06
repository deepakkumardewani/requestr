import {
  bareHostname,
  resolvePublicAddresses,
  SsrfRejection,
} from "@/lib/server/ssrfGuard";

/**
 * Opt-in for production deployments that must reach private networks
 * (e.g. a self-hosted instance calling intranet APIs).
 */
export const ALLOW_PRIVATE_NETWORK_ENV = "PROXY_ALLOW_PRIVATE_NETWORK";
/** Matches the Fetch spec's redirect limit so guarded and unguarded modes behave alike. */
export const PROXY_MAX_REDIRECTS = 20;

const ALLOWED_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);
const HTTP_SEE_OTHER = 303;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([
  301, 302, 303, 307, 308,
]);
/** Request-body headers the Fetch spec drops when a redirect turns the request into a GET. */
const BODY_HEADERS: readonly string[] = [
  "content-type",
  "content-length",
  "content-encoding",
  "content-language",
  "content-location",
];
/** Credentials the Fetch spec drops when a redirect crosses origins. */
const CREDENTIAL_HEADERS: readonly string[] = [
  "authorization",
  "cookie",
  "proxy-authorization",
];

/**
 * Every app request goes through this proxy (requestRunner has no direct
 * browser path), so blocking private targets everywhere would break the
 * common "call my localhost API" workflow in dev and self-hosted setups.
 * The guard is therefore enforced only in production, where the server's own
 * network (cloud metadata, internal services) is what an attacker would reach.
 * Read per request so tests and runtime config changes take effect.
 */
export function isPrivateNetworkGuardEnabled(): boolean {
  if (process.env.NODE_ENV !== "production") return false;
  return process.env[ALLOW_PRIVATE_NETWORK_ENV] !== "true";
}

/** Throws `SsrfRejection` when the URL isn't http(s) or any resolved address is private. */
export async function assertPublicTarget(url: URL): Promise<void> {
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new SsrfRejection(
      "INVALID_URL",
      "Only http and https URLs can be requested.",
    );
  }
  await resolvePublicAddresses(bareHostname(url));
}

type RedirectState = { url: URL; init: RequestInit };

function nextRedirectState(
  current: RedirectState,
  response: Response,
  location: string,
): RedirectState {
  const url = new URL(location, current.url);
  const headers = new Headers(current.init.headers);
  const method = (current.init.method ?? "GET").toUpperCase();
  const becomesGet =
    (response.status === HTTP_SEE_OTHER && method !== "HEAD") ||
    (response.status <= 302 && method === "POST");
  if (becomesGet) {
    for (const name of BODY_HEADERS) headers.delete(name);
  }
  if (url.origin !== current.url.origin) {
    for (const name of CREDENTIAL_HEADERS) headers.delete(name);
  }
  return {
    url,
    init: {
      ...current.init,
      headers,
      method: becomesGet ? "GET" : method,
      body: becomesGet ? undefined : current.init.body,
    },
  };
}

/**
 * Follows redirects by hand so every hop is re-checked; `redirect: "follow"`
 * would let a public URL bounce the server to a private one. The caller must
 * have vetted `url` itself with `assertPublicTarget`.
 * Known gap: DNS can still change between the check and the connect
 * (rebinding); closing it needs a pinned-lookup dispatcher.
 */
export async function fetchFollowingGuardedRedirects(
  url: URL,
  init: RequestInit,
): Promise<Response> {
  let state: RedirectState = { url, init: { ...init, redirect: "manual" } };
  for (let hop = 0; hop <= PROXY_MAX_REDIRECTS; hop++) {
    const response = await fetch(state.url, state.init);
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;
    await response.body?.cancel();
    state = nextRedirectState(state, response, location);
    await assertPublicTarget(state.url);
  }
  throw new Error(`Too many redirects (more than ${PROXY_MAX_REDIRECTS})`);
}
