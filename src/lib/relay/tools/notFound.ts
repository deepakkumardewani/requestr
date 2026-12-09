import type { StoreAccess } from "../storeAccess";

/**
 * One place for "that id does not exist" so every site gives the model the same
 * way out: real candidates with ids, and where to get a valid one. A bare
 * "not found" taught the model to retry the same half-remembered id.
 */

const MAX_SUGGESTIONS = 5;
/** Shorter prefixes match too many ids to be a safe guess. */
const MIN_PREFIX_LENGTH = 6;

type Named = { id: string; name: string };

const SCORE = { idPrefix: 0, nameEqual: 1, nameContains: 2, tokenOverlap: 3 };

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Lower is closer; null means unrelated. */
function closeness(entry: Named, needle: string): number | null {
  const id = entry.id.toLowerCase();
  const name = entry.name.toLowerCase();
  if (needle.length >= MIN_PREFIX_LENGTH && id.startsWith(needle.slice(0, 8))) {
    return SCORE.idPrefix;
  }
  if (name === needle) return SCORE.nameEqual;
  if (name.includes(needle) || needle.includes(name)) {
    return SCORE.nameContains;
  }
  const wanted = new Set(tokens(needle));
  return tokens(name).some((token) => wanted.has(token))
    ? SCORE.tokenOverlap
    : null;
}

function closest(entries: readonly Named[], needle: string): Named[] {
  const lower = needle.trim().toLowerCase();
  return entries
    .flatMap((entry) => {
      const score = closeness(entry, lower);
      return score === null ? [] : [{ entry, score }];
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ entry }) => entry);
}

const listOf = (entries: readonly Named[]) =>
  entries.map((entry) => `${entry.name} (${entry.id})`).join(", ");

/**
 * An id the model typed that is an unambiguous unique id prefix, or the exact
 * unique name, of one request. Null when nothing or several match.
 */
export function resolveRequestId(
  store: StoreAccess,
  given: string,
): string | null {
  const needle = given.trim().toLowerCase();
  if (!needle) return null;
  const requests = store.requests();
  const byPrefix =
    needle.length >= MIN_PREFIX_LENGTH
      ? requests.filter((r) => r.id.toLowerCase().startsWith(needle))
      : [];
  const matches =
    byPrefix.length > 0
      ? byPrefix
      : requests.filter((r) => r.name.trim().toLowerCase() === needle);
  return matches.length === 1 ? matches[0].id : null;
}

/** One id, or several that were all wrong (the multi-delete case). */
export function requestNotFound(
  store: StoreAccess,
  ids: string | readonly string[],
): string {
  const id = typeof ids === "string" ? ids : ids.join(", ");
  const near = closest(store.requests(), id);
  const hint = "use an exact id from search_workspace or get_collection";
  return near.length > 0
    ? `request not found: ${id}. Close matches: ${listOf(near)}; ${hint}`
    : `request not found: ${id}. ${hint}`;
}

/** Same recovery for chains, so a wrong chain id also points at real ones. */
export function chainNotFound(store: StoreAccess, id: string): string {
  const near = closest(store.chains(), id);
  const hint = "use an exact id from search_workspace or list the chains";
  return near.length > 0
    ? `chain not found: ${id}. Close matches: ${listOf(near)}; ${hint}`
    : `chain not found: ${id}. ${hint}`;
}
