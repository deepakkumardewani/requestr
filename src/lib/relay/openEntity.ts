import { sectionFromHash } from "@/app/settings/constants";
import { useFolderExpandStore } from "@/stores/useFolderExpandStore";
import { useSettingsSectionStore } from "@/stores/useSettingsSectionStore";
import type { RequestModel } from "@/types";
import type {
  ChangeSpec,
  CommitOutcome,
  TabSnapshot,
  WorkspaceWriter,
} from "./changeLog";
import type { EntityLinkKind } from "./entityLinks";
import type { StoreAccess } from "./storeAccess";
import { requestNotFound } from "./tools/notFound";

/**
 * Where each non-request kind lives. Only requests open as tabs; the rest are
 * reached by route, which the caller (a React component) navigates to.
 */
/** The workspace home. `/` is the landing page, so it is never a target. */
export const WORKSPACE_HOME_ROUTE = "/app";
export const ENVIRONMENTS_ROUTE = "/environments";

/** What `open_item` can open: every linkable entity, plus a folder inside its collection. */
export type OpenableKind = EntityLinkKind | "folder";

const ENTITY_ROUTES: Record<
  Exclude<OpenableKind, "request">,
  (id: string) => string
> = {
  collection: () => WORKSPACE_HOME_ROUTE,
  folder: () => WORKSPACE_HOME_ROUTE,
  environment: () => ENVIRONMENTS_ROUTE,
  chain: (id) => `/chain/${id}`,
};

/** Where Relay-written settings can be reviewed; the section rides along as the hash. */
export const SETTINGS_ROUTE = "/settings";

/** What a Changes summary row can open: an entity, or a section of Settings. */
export type OpenTarget =
  | { kind: EntityLinkKind | "folder"; id: string }
  | { kind: "settings"; id: string };

/** The route for a non-request target; requests open as tabs, so they have none. */
export function routeForTarget(target: OpenTarget): string | null {
  if (target.kind === "request") return null;
  if (target.kind === "settings") {
    return target.id ? `${SETTINGS_ROUTE}#${target.id}` : SETTINGS_ROUTE;
  }
  return ENTITY_ROUTES[target.kind](target.id);
}

/**
 * Navigates to `href`. A Settings link first records its section in the store,
 * because Next fires no hashchange when Settings is already the current page.
 */
export function pushRoute(href: string, push: (href: string) => void): void {
  const [path, hash] = href.split("#");
  const section = path === SETTINGS_ROUTE ? sectionFromHash(`#${hash}`) : null;
  if (section) useSettingsSectionStore.getState().request(section);
  push(href);
}

/** The entity kind each create tool makes; its id is the first of `createdIds`. */
const CREATED_KIND_BY_TOOL: Readonly<Record<string, EntityLinkKind>> = {
  create_request: "request",
  create_chain: "chain",
  create_collection: "collection",
  create_environment: "environment",
  duplicate_collection: "collection",
  duplicate_chain: "chain",
  duplicate_environment: "environment",
};

/**
 * What a finished create tool made, so its step row can offer Open while the
 * turn is still running. Null for every other tool or an unusable result.
 */
export function createdTarget(
  toolName: string,
  data: unknown,
): OpenTarget | null {
  const kind = CREATED_KIND_BY_TOOL[toolName];
  const createdIds = (data as { createdIds?: unknown } | null)?.createdIds;
  const id = Array.isArray(createdIds) ? createdIds[0] : undefined;
  return kind && typeof id === "string" ? { kind, id } : null;
}

export type OpenEntityDeps = {
  store: StoreAccess;
  /** Absent when no writer is wired up; opening a request then fails like any write. */
  writer: WorkspaceWriter | undefined;
  /** Applies the open: the tool records it in the change log, the pill just runs it. */
  commit: (spec: ChangeSpec) => Promise<CommitOutcome>;
};

/** Opens a folder's collection and expands the folder and every parent so the folder is visible. */
function expandFolderPath(store: StoreAccess, folderId: string): void {
  const { setExpanded, openCollection } = useFolderExpandStore.getState();
  let current = store.folders().find((folder) => folder.id === folderId);
  if (current) openCollection(current.collectionId);
  while (current) {
    setExpanded(current.id, true);
    const parentId: string | null = current.parentFolderId;
    current = parentId
      ? store.folders().find((folder) => folder.id === parentId)
      : undefined;
  }
}

/** Makes a collection or folder visible in the tree: a collection opens, a folder expands with all its parents. */
export function expandInTree(
  store: StoreAccess,
  kind: "collection" | "folder",
  id: string,
): void {
  if (kind === "folder") expandFolderPath(store, id);
  else useFolderExpandStore.getState().openCollection(id);
}

/** Navigates to `route` unless the user is already on it or no navigator is wired up. */
function navigateUnlessAt(
  route: string,
  navigate: ((href: string) => void) | undefined,
): void {
  if (!navigate) return;
  if (typeof window !== "undefined" && window.location.pathname === route) {
    return;
  }
  navigate(route);
}

/**
 * Shows the request being sent: brings the user to the workspace (the request
 * view) when they are on another page, and opens or focuses its tab unless it
 * is already the active one.
 */
export function focusRequestTab(
  writer: WorkspaceWriter | undefined,
  request: RequestModel,
  navigate?: (href: string) => void,
): void {
  navigateUnlessAt(WORKSPACE_HOME_ROUTE, navigate);
  if (!writer) return;
  const active = writer
    .tabs()
    .find((tab) => tab.tabId === writer.activeTabId());
  if (active?.requestId === request.id) return;
  writer.openRequest(request);
}

/** Takes the user to a chain Relay is about to run, unless they are already there. */
export function showChainRun(
  chainId: string,
  navigate: ((href: string) => void) | undefined,
): void {
  const route = routeForTarget({ kind: "chain", id: chainId });
  if (route) navigateUnlessAt(route, navigate);
}

/**
 * The one implementation behind the `open_item` tool and the pill click.
 * Requests open (or focus) a tab; other kinds answer with the route to visit.
 */
export async function openEntity(
  kind: OpenableKind,
  id: string,
  { store, writer, commit }: OpenEntityDeps,
): Promise<CommitOutcome> {
  if (kind !== "request") {
    if (!store.exists(kind, id)) {
      return { ok: false, error: `${kind} not found: ${id}` };
    }
    if (kind === "folder" || kind === "collection") {
      expandInTree(store, kind, id);
    }
    return { ok: true, data: { href: ENTITY_ROUTES[kind](id) } };
  }
  const request = store.requests().find((item) => item.id === id);
  if (!request) return { ok: false, error: requestNotFound(store, id) };
  const alreadyOpen =
    writer?.tabs().some((tab) => tab.requestId === id) ?? false;
  const before: TabSnapshot = {
    openedForRequestId: alreadyOpen ? null : id,
    activateTabId: writer?.activeTabId() ?? null,
  };
  return commit({
    entity: "tab",
    entityId: id,
    summary: `Opened "${request.name}"`,
    before,
    mutate: () => writer?.openRequest(request),
  });
}
