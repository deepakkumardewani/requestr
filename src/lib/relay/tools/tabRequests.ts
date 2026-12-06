import { buildUrlWithParams, syncParamsFromUrl } from "@/lib/utils";
import { useTabsStore } from "@/stores/useTabsStore";
import type { AuthConfig, HttpTab, KVPair, TabState } from "@/types";
import { commitChange, snapshotTabRequest } from "../changeLog";
import { RELAY_MESSAGE_LOG_CAP } from "../constants";
import { fenceUntrustedBody } from "../fence";
import { redactBody, redactUrl } from "../redact";
import type {
  ConfirmPreview,
  ToolContext,
  ToolImpl,
  ToolOutcome,
} from "./registry";
import {
  scriptsDetail,
  scriptsProblem,
  secretPairProblem,
  toAuthConfig,
  toBody,
  toPair,
  urlProblem,
} from "./requestWrite";
import { type RelayToolInput, SOCKETIO_DEFAULT_EVENT } from "./schemas";
import {
  describeHttpFields,
  redactAuth,
  redactPairs,
  UNTRUSTED_NOTICE,
} from "./workspaceRead";

/**
 * GraphQL, WebSocket and Socket.IO tools, plus in-place edits of unsaved HTTP
 * tabs. They only open and edit tabs: nothing
 * is saved to a collection, connected or sent, so the user stays in control of
 * the first network call (FR-140..145).
 */

const NOTHING_TO_CHANGE = "nothing to change: every field was null";
const DEFAULT_VARIABLES = "{}";
const KIND_LABEL = {
  graphql: "GraphQL",
  websocket: "WebSocket",
  socketio: "Socket.IO",
  http: "HTTP",
} as const;

const fail = (error: string): ToolOutcome => ({ ok: false, error });

export const findTab = (tabId: string): TabState | undefined =>
  useTabsStore.getState().tabs.find((tab) => tab.tabId === tabId);

type HeaderInput = { key: string; value: string; enabled: boolean }[] | null;
type AuthInput = Parameters<typeof toAuthConfig>[0] | null;

/** The checks every kind shares: URL characters, literal secrets in headers and auth. */
function commonProblem(input: {
  url: string | null;
  headers: HeaderInput;
}): string | null {
  const urlIssue = input.url === null ? null : urlProblem(input.url);
  return urlIssue ?? secretPairProblem(input.headers ?? []);
}

function resolveAuth(auth: AuthInput): AuthConfig | string {
  return auth ? toAuthConfig(auth) : { type: "none" };
}

const toPairs = (headers: HeaderInput): KVPair[] =>
  (headers ?? []).map((header) => toPair(header));

/** Opens the tab through the change log; the new tab id is only known once it exists. */
async function openTabRequest(
  { write }: ToolContext,
  initial: Partial<TabState>,
): Promise<ToolOutcome> {
  let tabId = "";
  const kind = initial.type as keyof typeof KIND_LABEL;
  const outcome = await commitChange(write, {
    entity: "tabRequest",
    // Read after `mutate` runs, when openTab has assigned the id.
    get entityId() {
      return tabId;
    },
    summary: `Opened ${KIND_LABEL[kind]} tab "${initial.name}"`,
    before: null,
    mutate: () => {
      useTabsStore.getState().openTab(initial);
      tabId = useTabsStore.getState().activeTabId ?? "";
    },
  });
  return outcome.ok ? { ok: true, data: { ...outcome.data, tabId } } : outcome;
}

const createGraphqlRequest: ToolImpl<"create_graphql_request"> = {
  name: "create_graphql_request",
  run: async (input, context) => {
    const problem = commonProblem(input);
    if (problem) return fail(problem);
    const auth = resolveAuth(input.auth);
    if (typeof auth === "string") return fail(auth);
    return openTabRequest(context, {
      type: "graphql",
      name: input.name.trim(),
      url: input.url.trim(),
      query: input.query,
      variables: input.variables?.trim() || DEFAULT_VARIABLES,
      operationName: input.operationName ?? "",
      headers: toPairs(input.headers),
      auth,
    });
  },
};

const createWebsocketRequest: ToolImpl<"create_websocket_request"> = {
  name: "create_websocket_request",
  run: async (input, context) => {
    const problem = commonProblem(input);
    if (problem) return fail(problem);
    return openTabRequest(context, {
      type: "websocket",
      name: input.name.trim(),
      url: input.url.trim(),
      headers: toPairs(input.headers),
      draft: input.draft ?? "",
    });
  },
};

const createSocketioRequest: ToolImpl<"create_socketio_request"> = {
  name: "create_socketio_request",
  run: async (input, context) => {
    const problem = commonProblem(input);
    if (problem) return fail(problem);
    return openTabRequest(context, {
      type: "socketio",
      name: input.name.trim(),
      url: input.url.trim(),
      headers: toPairs(input.headers),
      draft: input.draft ?? "",
      eventName: input.eventName ?? SOCKETIO_DEFAULT_EVENT,
    });
  },
};

/* --------------------------------- update ---------------------------------- */

type UpdateInput = RelayToolInput<"update_tab_request">;

/** URL, secrets in headers, params and auth, and literal secrets in scripts. */
function updateProblem(input: UpdateInput): string | null {
  if (input.name?.trim() === "") return "name must not be empty";
  return (
    commonProblem(input) ??
    secretPairProblem(input.params ?? []) ??
    scriptsProblem(input.preScript, input.postScript)
  );
}

/** Keeps an HTTP tab's URL query and params rows in step, as the URL bar and params table do. */
function syncUrlAndParams(
  tab: HttpTab,
  input: UpdateInput,
): Pick<HttpTab, "url" | "params"> | null {
  if (input.url === null && input.params === null) return null;
  let url = input.url?.trim() ?? tab.url;
  let params = tab.params;
  if (input.url !== null) {
    const { pathParams, queryParams } = syncParamsFromUrl(url, params);
    params = [...pathParams, ...queryParams];
  }
  if (input.params !== null) {
    const query = input.params.map((pair) => toPair(pair, "query"));
    url = buildUrlWithParams(url, query);
    params = [...params.filter((pair) => pair.type === "path"), ...query];
  }
  return { url, params };
}

/** Only the fields that were given; null means "leave as it is". */
function buildPatch(
  tab: TabState,
  input: UpdateInput,
): Record<string, unknown> | string {
  const problem = updateProblem(input);
  if (problem) return problem;
  const auth = input.auth === null ? undefined : toAuthConfig(input.auth);
  if (typeof auth === "string") return auth;

  const patch: Record<string, unknown> = {
    name: input.name?.trim(),
    url: input.url?.trim(),
    headers: input.headers === null ? undefined : toPairs(input.headers),
    method: input.method ?? undefined,
    body: input.body === null ? undefined : toBody(input.body),
    preScript: input.preScript ?? undefined,
    postScript: input.postScript ?? undefined,
    query: input.query ?? undefined,
    variables: input.variables?.trim() || undefined,
    operationName: input.operationName ?? undefined,
    auth,
    draft: input.draft ?? undefined,
    eventName: input.eventName ?? undefined,
    ...(tab.type === "http" ? syncUrlAndParams(tab, input) : {}),
  };
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  );
}

function kindMismatch(tab: TabState, input: UpdateInput): string | null {
  if (tab.type !== input.kind) {
    return `tab ${input.tabId} is a ${tab.type} tab, not ${input.kind}`;
  }
  // A saved request is edited through the request tools, which also settle its unsaved tab edits.
  return tab.type === "http" && tab.requestId
    ? `tab ${input.tabId} holds the saved request ${tab.requestId}; use update_request and the set_request_* tools with that requestId`
    : null;
}

/** The card names the live tab, and shows every script being written in full (HH-H03). */
function describeTabUpdate(input: UpdateInput): ConfirmPreview {
  const writesScripts = input.preScript !== null || input.postScript !== null;
  return {
    action: "change",
    severity: "caution",
    targets: [findTab(input.tabId)?.name ?? input.tabId],
    count: 1,
    ...(writesScripts
      ? { detail: scriptsDetail(input.preScript, input.postScript) }
      : {}),
  };
}

const updateTabRequest: ToolImpl<"update_tab_request"> = {
  name: "update_tab_request",
  describe: describeTabUpdate,
  run: async (input, { write }) => {
    const tab = findTab(input.tabId);
    if (!tab) return fail(`tab not found: ${input.tabId}`);
    const mismatch = kindMismatch(tab, input);
    if (mismatch) return fail(mismatch);
    const patch = buildPatch(tab, input);
    if (typeof patch === "string") return fail(patch);
    if (Object.keys(patch).length === 0) return fail(NOTHING_TO_CHANGE);

    return commitChange(write, {
      entity: "tabRequest",
      entityId: tab.tabId,
      summary: `Updated ${KIND_LABEL[input.kind]} tab "${tab.name}"`,
      before: snapshotTabRequest(tab),
      mutate: () =>
        useTabsStore
          .getState()
          .updateTabState(tab.tabId, patch as Partial<TabState>),
    });
  },
};

/* ----------------------------------- read ---------------------------------- */

function describeMessages(tab: TabState & { type: "websocket" | "socketio" }) {
  const recent = tab.messageLog.slice(-RELAY_MESSAGE_LOG_CAP);
  return {
    totalMessages: tab.messageLog.length,
    untrusted: true,
    notice: UNTRUSTED_NOTICE,
    messages: recent.map(({ direction, data, timestamp }) => ({
      direction,
      data: fenceUntrustedBody(redactBody(data)),
      timestamp,
    })),
  };
}

const getTabRequest: ToolImpl<"get_tab_request"> = {
  name: "get_tab_request",
  run: ({ tabId }, { redact }) => {
    const tab = findTab(tabId);
    if (!tab) return fail(`tab not found: ${tabId}`);
    if (tab.type === "http") {
      return {
        ok: true,
        data: {
          tabId: tab.tabId,
          kind: tab.type,
          name: tab.name,
          requestId: tab.requestId,
          isDirty: tab.isDirty,
          ...describeHttpFields(tab, redact),
        },
      };
    }
    const base = {
      tabId: tab.tabId,
      kind: tab.type,
      name: tab.name,
      url: redactUrl(tab.url, redact),
      headers: redactPairs(tab.headers, redact),
    };
    if (tab.type === "graphql") {
      return {
        ok: true,
        data: {
          ...base,
          query: redactBody(tab.query, redact),
          variables: redactBody(tab.variables, redact),
          operationName: tab.operationName,
          auth: redactAuth(tab.auth, redact),
        },
      };
    }
    return {
      ok: true,
      data: {
        ...base,
        draft: redactBody(tab.draft ?? "", redact),
        ...(tab.type === "socketio"
          ? { eventName: tab.eventName ?? SOCKETIO_DEFAULT_EVENT }
          : {}),
        ...describeMessages(tab),
      },
    };
  },
};

export const tabRequestTools = [
  createGraphqlRequest,
  createWebsocketRequest,
  createSocketioRequest,
  updateTabRequest,
  getTabRequest,
] as const;
