import { withoutNodes } from "@/stores/useChainStore";
import type { RequestModel } from "@/types";
import type { Chain } from "@/types/chain";
import { captureTree, commitChange, type WriteContext } from "../changeLog";
import type { StoreAccess } from "../storeAccess";
import { chainNotFound, requestNotFound } from "./notFound";
import type {
  ConfirmPreview,
  ToolContext,
  ToolImpl,
  ToolOutcome,
} from "./registry";
import { folderIdError, PREVIEW_TARGETS_MAX } from "./schemas";
import { dirtyTabsAmongRequests, settleDirtyTabsForDelete } from "./tabs";

/**
 * Destructive tools (SPEC section 5). The registry refuses to run any of them
 * without an Approve token (FR-42), and every delete is logged with the state
 * it removed so the Change Card can bring it back (FR-41).
 */

const fail = (error: string): ToolOutcome => ({ ok: false, error });

const unique = (ids: readonly string[]): string[] => [...new Set(ids)];

function findRequests(store: StoreAccess, ids: readonly string[]) {
  return unique(ids)
    .map((id) => store.requests().find((request) => request.id === id))
    .filter((request): request is RequestModel => request !== undefined);
}

/** All-or-nothing: names every id that matches no request so nothing is deleted (HH-M10, A19). */
function missingRequestsError(
  store: StoreAccess,
  ids: readonly string[],
): ToolOutcome | null {
  const known = new Set(store.requests().map((request) => request.id));
  const missing = unique(ids).filter((id) => !known.has(id));
  if (missing.length === 0) return null;
  return fail(requestNotFound(store, missing));
}

function treeName(store: StoreAccess, id: string): string | null {
  const collection = store.collections().find((item) => item.id === id);
  return (
    collection?.name ??
    store.folders().find((folder) => folder.id === id)?.name ??
    null
  );
}

/** Items inside the tree that deleting it would take along. */
function treeChildCount(store: StoreAccess, id: string): number {
  const tree = captureTree(store, id);
  if (!tree) return 0;
  // A folder snapshot lists the folder itself first; it is not its own child.
  const ownFolders = tree.collection ? 0 : 1;
  return tree.folders.length - ownFolders + tree.requests.length;
}

const NOTHING_TO_DELETE = "nothing to delete";

/** The card for deleting these requests, including open tabs that would lose edits (FR-133). */
function requestsPreview(requests: readonly RequestModel[]): ConfirmPreview {
  const dirtyTabs = dirtyTabsAmongRequests(
    requests.map((request) => request.id),
  );
  return {
    action: "delete",
    severity: "danger",
    targets: requests.slice(0, PREVIEW_TARGETS_MAX).map((r) => r.name),
    count: requests.length,
    ...(dirtyTabs.length > 0 ? { dirtyTabs } : {}),
  };
}

async function removeRequests(
  requests: readonly RequestModel[],
  write: WriteContext | undefined,
) {
  const label =
    requests.length === 1
      ? `Deleted request "${requests[0].name}"`
      : `Deleted ${requests.length} requests`;
  return commitChange(
    write,
    {
      entity: "requests",
      entityId: requests.map((request) => request.id).join(","),
      summary: label,
      before: requests,
      mutate: () => {
        for (const request of requests) {
          write?.writer.remove("request", request.id);
        }
      },
    },
    { deletedIds: requests.map((request) => request.id) },
  );
}

/** Requests inside a collection or folder, at any depth. */
function requestsInTree(store: StoreAccess, id: string): RequestModel[] {
  return captureTree(store, id)?.requests ?? [];
}

const deleteRequests: ToolImpl<"delete_requests"> = {
  name: "delete_requests",
  refs: ({ ids }) => ids.map((id) => ({ kind: "request" as const, id })),
  describe: ({ ids }, store): ConfirmPreview =>
    requestsPreview(findRequests(store, ids)),
  run: async ({ ids }, { store, write, selection }) => {
    const missing = missingRequestsError(store, ids);
    if (missing) return missing;
    const blocked = settleDirtyTabsForDelete(ids, selection);
    if (blocked) return blocked;
    // Read after settling so a Save all lands in the snapshot Undo restores.
    const requests = findRequests(store, ids);
    if (requests.length === 0) return fail(NOTHING_TO_DELETE);
    return removeRequests(requests, write);
  },
};

const deleteRequestsInCollection: ToolImpl<"delete_requests_in_collection"> = {
  name: "delete_requests_in_collection",
  describe: ({ collectionId }, store): ConfirmPreview =>
    requestsPreview(requestsInTree(store, collectionId)),
  run: async ({ collectionId }, { store, write, selection }) => {
    if (treeName(store, collectionId) === null) {
      return fail(`collection not found: ${collectionId}`);
    }
    const blocked = settleDirtyTabsForDelete(
      requestsInTree(store, collectionId).map((request) => request.id),
      selection,
    );
    if (blocked) return blocked;
    const requests = requestsInTree(store, collectionId);
    if (requests.length === 0) return fail(NOTHING_TO_DELETE);
    return removeRequests(requests, write);
  },
};

function describeTreeDelete(
  ids: readonly string[],
  store: StoreAccess,
): ConfirmPreview {
  const roots = unique(ids).filter((id) => treeName(store, id) !== null);
  const dirtyTabs = dirtyTabsAmongRequests(
    roots.flatMap((id) => requestsInTree(store, id).map((r) => r.id)),
  );
  return {
    action: "delete",
    severity: "danger",
    targets: roots
      .slice(0, PREVIEW_TARGETS_MAX)
      .map((id) => treeName(store, id) ?? id),
    count: roots.length,
    childCount: roots.reduce(
      (total, id) => total + treeChildCount(store, id),
      0,
    ),
    ...(dirtyTabs.length > 0 ? { dirtyTabs } : {}),
  };
}

async function deleteTrees(
  ids: readonly string[],
  { store, write, selection }: ToolContext,
): Promise<ToolOutcome> {
  const missing = unique(ids).filter((id) => treeName(store, id) === null);
  if (missing.length > 0) {
    return fail(`collection not found: ${missing.join(", ")}`);
  }
  const blocked = settleDirtyTabsForDelete(
    unique(ids).flatMap((id) =>
      requestsInTree(store, id).map((request) => request.id),
    ),
    selection,
  );
  if (blocked) return blocked;

  const changes: Record<string, unknown>[] = [];
  const deletedIds: string[] = [];
  for (const id of unique(ids)) {
    // An earlier id may have been inside this one's parent and taken it along.
    const name = treeName(store, id);
    const tree = captureTree(store, id);
    if (name === null || tree === null) continue;
    const isCollection = tree.collection !== null;
    const outcome = await commitChange(write, {
      entity: "tree",
      entityId: id,
      summary: `Deleted ${isCollection ? "collection" : "folder"} "${name}"`,
      before: tree,
      mutate: () =>
        write?.writer.remove(isCollection ? "collection" : "folder", id),
    });
    if (!outcome.ok) return outcome;
    changes.push(outcome.data);
    deletedIds.push(id);
  }
  if (changes.length === 0) return fail(NOTHING_TO_DELETE);
  // The first change drives the card's Undo; "Undo all" covers the rest.
  const [first] = changes;
  return {
    ok: true,
    data: {
      ...first,
      summary:
        changes.length === 1
          ? first.summary
          : `Deleted ${changes.length} collections or folders`,
      changeIds: changes.map((change) => change.changeId),
      deletedIds,
    },
  };
}

/** Refuses a folder id (naming delete_folder) so a collection delete never takes a folder along. */
function folderIdProblem(store: StoreAccess, ids: readonly string[]) {
  const folderId = ids.find(
    (id) => !store.exists("collection", id) && store.exists("folder", id),
  );
  return folderId ? folderIdError(folderId, "delete_folder") : null;
}

const deleteCollection: ToolImpl<"delete_collection"> = {
  name: "delete_collection",
  validate: ({ ids }, { store }) => folderIdProblem(store, ids),
  describe: ({ ids }, store) => describeTreeDelete(ids, store),
  run: ({ ids }, context) => {
    const problem = folderIdProblem(context.store, ids);
    return problem ? fail(problem) : deleteTrees(ids, context);
  },
};

/** The folder-only entry to the same delete: a collection id is not a folder, so it is refused. */
const deleteFolder: ToolImpl<"delete_folder"> = {
  name: "delete_folder",
  refs: ({ id }) => [{ kind: "folder", id }],
  describe: ({ id }, store) => describeTreeDelete([id], store),
  run: ({ id }, context) => deleteTrees([id], context),
};

const deleteEnvironment: ToolImpl<"delete_environment"> = {
  name: "delete_environment",
  refs: ({ id }) => [{ kind: "environment", id }],
  describe: ({ id }, store): ConfirmPreview => ({
    action: "delete",
    severity: "danger",
    targets: store
      .environments()
      .filter((env) => env.id === id)
      .map((env) => env.name),
    count: 1,
  }),
  run: async ({ id }, { store, write }) => {
    const environment = store.environments().find((env) => env.id === id);
    if (!environment) return fail(`environment not found: ${id}`);
    return commitChange(write, {
      entity: "environment",
      entityId: id,
      summary: `Deleted environment "${environment.name}"`,
      before: environment,
      mutate: () => write?.writer.remove("environment", id),
    });
  },
};

const findChain = (store: StoreAccess, id: string): Chain | undefined =>
  store.chains().find((chain) => chain.id === id);

const chainNodeCount = (chain: Chain): number =>
  chain.nodeIds.length + chain.blocks.length;

/** A request node reads as its request's name, a block as its type. */
function chainNodeName(store: StoreAccess, chain: Chain, nodeId: string) {
  const request = store.requests().find((item) => item.id === nodeId);
  if (request && chain.nodeIds.includes(nodeId)) return request.name;
  const block = chain.blocks.find((item) => item.id === nodeId);
  return block
    ? "name" in block && block.name
      ? block.name
      : block.type
    : null;
}

const deleteChain: ToolImpl<"delete_chain"> = {
  name: "delete_chain",
  refs: ({ id }) => [{ kind: "chain", id }],
  describe: ({ id }, store): ConfirmPreview => {
    const chain = findChain(store, id);
    return {
      action: "delete",
      severity: "danger",
      targets: chain ? [chain.name] : [],
      count: 1,
      childCount: chain ? chainNodeCount(chain) : 0,
    };
  },
  run: async ({ id }, { store, write }) => {
    const chain = findChain(store, id);
    if (!chain) return fail(chainNotFound(store, id));
    return commitChange(write, {
      entity: "chain",
      entityId: id,
      summary: `Deleted chain "${chain.name}"`,
      before: chain,
      mutate: () => write?.writer.remove("chain", id),
    });
  },
};

const deleteChainNode: ToolImpl<"delete_chain_node"> = {
  name: "delete_chain_node",
  refs: ({ chainId }) => [{ kind: "chain", id: chainId }],
  describe: ({ chainId, nodeId }, store): ConfirmPreview => {
    const chain = findChain(store, chainId);
    const name = chain ? chainNodeName(store, chain, nodeId) : null;
    return {
      action: "delete",
      severity: "danger",
      targets: name ? [name] : [],
      count: 1,
      childCount: chain ? chainNodeCount(chain) : 0,
    };
  },
  run: async ({ chainId, nodeId }, { store, write }) => {
    const chain = findChain(store, chainId);
    if (!chain) return fail(chainNotFound(store, chainId));
    const name = chainNodeName(store, chain, nodeId);
    if (name === null) {
      return fail(`node not found in chain: ${nodeId}`);
    }
    return commitChange(
      write,
      {
        entity: "chain",
        entityId: chainId,
        summary: `Removed "${name}" from chain "${chain.name}"`,
        before: chain,
        mutate: () => write?.writer.put("chain", withoutNodes(chain, [nodeId])),
      },
      { chainId, nodeId },
    );
  },
};

export const destructiveTools = [
  deleteRequests,
  deleteRequestsInCollection,
  deleteCollection,
  deleteFolder,
  deleteEnvironment,
  deleteChain,
  deleteChainNode,
] as const;
