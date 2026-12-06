import type { RequestModel } from "@/types";

export const ORPHAN_GROUP_ID = "__uncollected__";
export const ORPHAN_GROUP_NAME = "Uncategorized";

type CollectionRef = { id: string; name: string };

export type RequestGroup = {
  collectionId: string;
  name: string;
  requests: RequestModel[];
};

/**
 * Groups requests matching `term` (name, url or collection name,
 * case-insensitive) by collection, in collection order. Requests whose
 * collection is unknown go to a trailing fallback group.
 */
export function groupRequestsByCollection(
  requests: RequestModel[],
  collections: CollectionRef[],
  term: string,
): RequestGroup[] {
  const needle = term.toLowerCase();
  const byId = new Map<string, RequestGroup>();
  for (const c of collections) {
    byId.set(c.id, { collectionId: c.id, name: c.name, requests: [] });
  }
  const orphans: RequestGroup = {
    collectionId: ORPHAN_GROUP_ID,
    name: ORPHAN_GROUP_NAME,
    requests: [],
  };

  for (const req of requests) {
    const group = byId.get(req.collectionId) ?? orphans;
    const matches =
      group.name.toLowerCase().includes(needle) ||
      req.name.toLowerCase().includes(needle) ||
      req.url.toLowerCase().includes(needle);
    if (matches) group.requests.push(req);
  }

  return [...byId.values(), orphans].filter((g) => g.requests.length > 0);
}
