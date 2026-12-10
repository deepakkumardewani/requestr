import type { RequestModel } from "@/types";
import type { StoreAccess } from "../storeAccess";
import type { RelayToolInput } from "./schemas";

/**
 * Resolves the target of a bulk edit server-side, so the model names a
 * collection, folder or method instead of enumerating up to thousands of ids.
 */

export type BulkSelector = NonNullable<
  RelayToolInput<"bulk_update_requests">["selector"]
>;
type BulkTarget = Pick<
  RelayToolInput<"bulk_update_requests">,
  "ids" | "selector"
>;

/** `folderId` plus every folder under it, so a parent folder keeps its nested requests. */
function folderSubtree(store: StoreAccess, folderId: string): Set<string> {
  const folders = store.folders();
  const within = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      const nested =
        folder.parentFolderId !== null &&
        within.has(folder.parentFolderId) &&
        !within.has(folder.id);
      if (!nested) continue;
      within.add(folder.id);
      grew = true;
    }
  }
  return within;
}

export function requestsMatchingSelector(
  store: StoreAccess,
  selector: BulkSelector,
): RequestModel[] {
  const folders = selector.folderId
    ? folderSubtree(store, selector.folderId)
    : null;
  return store
    .requests()
    .filter(
      (request) =>
        request.collectionId === selector.collectionId &&
        (!folders ||
          (request.folderId != null && folders.has(request.folderId))) &&
        (!selector.method || request.method === selector.method),
    );
}

/** The requests a bulk call touches: the listed ids that exist, or the selector's matches. */
export function resolveBulkTargets(
  store: StoreAccess,
  { ids, selector }: BulkTarget,
): RequestModel[] {
  if (selector) return requestsMatchingSelector(store, selector);
  const wanted = new Set(ids ?? []);
  return store.requests().filter((request) => wanted.has(request.id));
}
