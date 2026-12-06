/**
 * Query-string helpers that keep `{{VAR}}` templates readable.
 *
 * The params table is the source of truth for query values; the URL bar is a
 * display of it. Braces are therefore left unencoded in the display URL, so a
 * complete `{{VAR}}` and a half-typed `{{US` both stay readable while typing,
 * and parsing the URL back yields the exact same value. The wire URL is built
 * from the RESOLVED params with full `encodeURIComponent` (see `buildFinalUrl`).
 */

const ENCODED_BRACE_PATTERN = /%7B|%7D/gi;

const BRACE_BY_ESCAPE: Record<string, string> = {
  "%7B": "{",
  "%7D": "}",
};

export type QueryPair = { key: string; value: string };

/** `encodeURIComponent` that leaves `{` and `}` as-is (for display URLs). */
export function encodeQueryPart(text: string): string {
  return encodeURIComponent(text).replace(
    ENCODED_BRACE_PATTERN,
    (sequence) => BRACE_BY_ESCAPE[sequence.toUpperCase()] ?? sequence,
  );
}

/** Serialises pairs as `k=v&k2=v2`, preserving `{{VAR}}` templates. */
export function serializeDisplayQuery(pairs: QueryPair[]): string {
  return pairs
    .map((p) => `${encodeQueryPart(p.key)}=${encodeQueryPart(p.value)}`)
    .join("&");
}

/** The query portion of a URL (between the first `?` and any `#`), or "". */
export function extractQuery(url: string): string {
  const queryStart = url.indexOf("?");
  if (queryStart === -1) return "";
  const query = url.slice(queryStart + 1);
  const hashStart = query.indexOf("#");
  return hashStart === -1 ? query : query.slice(0, hashStart);
}

/**
 * Parses a URL's query string into decoded pairs. Works on template URLs such as
 * `https://{{HOST}}/a?x={{V}}`, which `new URL()` rejects.
 */
export function parseQueryPairs(url: string): QueryPair[] {
  const query = extractQuery(url);
  if (!query) return [];
  return Array.from(new URLSearchParams(query).entries()).map(
    ([key, value]) => ({ key, value }),
  );
}

/** Decodes one `k` or `v` of a query segment the way URLSearchParams does. */
function decodeQueryPart(raw: string): string {
  return new URLSearchParams(`k=${raw}`).get("k") ?? raw;
}

function segmentKey(segment: string): string {
  return decodeQueryPart(segment.split("=")[0] ?? "");
}

const TEMPLATE_OPEN = "{{";
/** A whole `{{name}}` after `encodeURIComponent`, restored so it stays detectable as unresolved. */
const ENCODED_TEMPLATE_PATTERN = /%7B%7B([\w.]+)%7D%7D/gi;

function encodeResolvedPart(text: string): string {
  return encodeURIComponent(text).replace(
    ENCODED_TEMPLATE_PATTERN,
    (_match, name: string) => `{{${name}}}`,
  );
}

function resolveQuerySegment(
  segment: string,
  resolve: (text: string) => string,
): string {
  const equalsAt = segment.indexOf("=");
  // A bare `?{{QUERY}}` segment is a deliberate raw fragment: resolve verbatim.
  if (!segment.includes(TEMPLATE_OPEN) || equalsAt === -1) {
    return resolve(segment);
  }
  const key = resolve(decodeQueryPart(segment.slice(0, equalsAt)));
  const value = resolve(decodeQueryPart(segment.slice(equalsAt + 1)));
  return `${encodeResolvedPart(key)}=${encodeResolvedPart(value)}`;
}

/**
 * Resolves `{{VAR}}`s in a URL so query keys/values are encoded exactly once:
 * a resolved `a b&c` becomes one `a%20b%26c` value instead of leaking a new
 * segment. Segments without templates are kept verbatim; still-unresolved
 * `{{X}}` stay raw so callers can detect them.
 */
export function resolveUrlTemplate(
  url: string,
  resolve: (text: string) => string,
): string {
  const queryStart = url.indexOf("?");
  if (queryStart === -1) return resolve(url);
  const hashStart = url.indexOf("#", queryStart);
  const queryEnd = hashStart === -1 ? url.length : hashStart;
  const query = url
    .slice(queryStart + 1, queryEnd)
    .split("&")
    .map((segment) => resolveQuerySegment(segment, resolve))
    .join("&");
  const base = resolve(url.slice(0, queryStart));
  return `${base}?${query}${resolve(url.slice(queryEnd))}`;
}

/**
 * Drops `k=v` segments of `query` whose key is in `ownedKeys`, keeping all
 * other segments verbatim (their original encoding is preserved).
 */
export function dropQueryKeys(query: string, ownedKeys: Set<string>): string {
  return query
    .split("&")
    .filter((segment) => segment && !ownedKeys.has(segmentKey(segment)))
    .join("&");
}
