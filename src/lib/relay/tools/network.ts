import { buildActiveEnvVars } from "@/lib/activeEnvVars";
import {
  type AssertionReport,
  evaluateAssertionsForReport,
} from "@/lib/chainAssertions";
import type { RunCounts, RunStatus } from "@/lib/chainRunHistory";
import { buildExecutionOrder, runChain } from "@/lib/chainRunner";
import type { ReferencedChainGraph } from "@/lib/chainRunner/executors/subchain";
import {
  controlFlowNodeIds,
  filterGraphByNodeIds,
  graphFromBlocks,
  graphNodeIds,
} from "@/lib/chainRunner/runGraph";
import {
  idleRunState,
  makeOnUpdate,
  makeRunStep,
  resolveNodeMeta,
  resolveScopedGraph,
  stepKey,
} from "@/lib/chainRunner/stepRecording";
import { sliceChain } from "@/lib/chainSlice";
import { DEFAULT_REQUEST_TIMEOUT_MS } from "@/lib/constants";
import { runRequest } from "@/lib/requestRunner";
import {
  runPostResponseScript,
  runPreRequestScript,
  type ScriptPhaseReport,
  scriptConsoleLines,
  toScriptPhaseReport,
} from "@/lib/requestScripts";
import { resolveHttpRequestTemplate } from "@/lib/resolveRequest";
import { readActiveEnvVars, runScriptOnActiveEnv } from "@/lib/scriptEnv";
import {
  generateId,
  interpolateVariables,
  prependGlobalBaseUrl,
} from "@/lib/utils";
import { useChainRunStore } from "@/stores/useChainRunStore";
import { useChainStore } from "@/stores/useChainStore";
import { useCollectionsStore } from "@/stores/useCollectionsStore";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";
import { useHistoryStore } from "@/stores/useHistoryStore";
import { useResponseStore } from "@/stores/useResponseStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useTabsStore } from "@/stores/useTabsStore";
import { useUIStore } from "@/stores/useUIStore";
import type { RequestModel, ResponseData } from "@/types";
import type {
  AssertionResult,
  ChainNodeState,
  ChainRunState,
} from "@/types/chain";
import { createZustandWorkspaceWriter } from "../changeLog";
import { RELAY_MAX_SENDS_PER_TURN } from "../constants";
import { focusRequestTab, showChainRun } from "../openEntity";
import {
  buildRedactContext,
  type RedactContext,
  redactDeep,
  redactValue,
} from "../redact";
import { relayChangedScriptsInActiveThread } from "../scriptGate";
import { createZustandStoreAccess, type StoreAccess } from "../storeAccess";
import { chainNotFound, requestNotFound } from "./notFound";
import type { ConfirmPreview, ToolImpl, ToolOutcome } from "./registry";
import { hasAllowedScheme, scriptsDetail } from "./requestWrite";
import {
  describeBody,
  describeResponseSummary,
  UNTRUSTED_NOTICE,
} from "./workspaceRead";

/**
 * Network tools (SPEC section 5). Both need Approve first, and both reach the
 * network only through a `NetworkPort`, so a test can prove that nothing was
 * sent before the user said yes (FR-42).
 */

/** Failed steps listed back to the model; the rest are only counted. */
const FAILED_STEPS_MAX = 5;
const STEP_ERROR_CHARS = 200;
const NETWORK_UNAVAILABLE = "the network is not available right now";
const STOPPED = "stopped by the user";
/** Code the model reads when the per-turn send limit is hit; the text steers it to the allowed alternatives. */
export const SEND_CAP_REACHED_CODE = "send_cap_reached";
export const SEND_CAP_REACHED_ERROR = `${SEND_CAP_REACHED_CODE}: Relay sends at most ${RELAY_MAX_SENDS_PER_TURN} requests per turn (rate limits and safety), so this one was not sent. Tell the user, and offer to send one request per turn, run an existing chain, or build a chain from a few chosen requests. Do not retry.`;
/** Sends reserved so far in one turn; a new turn id starts the count over. */
export type SendSlots = { turnId: string; used: number };

/**
 * Reserves one send for the turn, synchronously at dispatch and before any
 * card, so parallel calls in one step cannot all see a free slot. A reserved
 * slot stays used whatever the user or the send does next. False over the cap.
 */
export function reserveSendSlot(slots: SendSlots, turnId: string): boolean {
  if (slots.turnId !== turnId) {
    slots.turnId = turnId;
    slots.used = 0;
  }
  if (slots.used >= RELAY_MAX_SENDS_PER_TURN) return false;
  slots.used += 1;
  return true;
}

const UNRESOLVED_VARIABLES_PREFIX = "unresolved variables: ";
const NOTHING_SENT_SUFFIX =
  " (no value in the active environment; nothing was sent)";
const SCHEME_REFUSED =
  "the address does not resolve to an http, https, ws or wss URL, so it was not sent";
const NO_BASE_URL =
  "no_base_url: the request URL is relative and no global base URL is set, so it was not sent";
const URL_SCHEME_PREFIX = /^[a-z][a-z0-9+.-]*:/i;

/** Transport and step errors can echo a URL or header, so they are scrubbed before the model sees them. */
function scrubbedMessage(
  error: unknown,
  fallback: string,
  redact: RedactContext,
): string {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? redactValue(message, redact) : fallback;
}

export type ChainRunReport = {
  status: RunStatus;
  counts: RunCounts;
  failed: { nodeId: string; label: string; error: string }[];
};

/** What the request's saved scripts did; a phase is absent when it has no script. */
export type SendScriptsReport = {
  pre?: ScriptPhaseReport;
  post?: ScriptPhaseReport;
};

export type SendOutcome = {
  response: ResponseData;
  scripts: SendScriptsReport;
  /** Pass or fail of the saved request's assertions; absent when it has none. */
  assertions?: AssertionReport;
};

export interface NetworkPort {
  /** Sends a saved request the way the Send button would (scripts included) and records the response. */
  send(requestId: string, signal?: AbortSignal): Promise<SendOutcome>;
  runChain(options: {
    chainId: string;
    fromNodeId: string | null;
    signal: AbortSignal;
  }): Promise<ChainRunReport>;
}

const fail = (error: string): ToolOutcome => ({ ok: false, error });

const HOST_PATTERN = /^(?:[a-z][a-z0-9+.-]*:)?\/\/(?:[^/?#@]*@)?([^/?#]*)/i;

/** `host[:port]` of a URL, or null for a relative or unparseable one. */
export function hostOf(url: string): string | null {
  return HOST_PATTERN.exec(url.trim())?.[1].toLowerCase() || null;
}

function activeVariables(store: StoreAccess): Record<string, string> {
  return buildActiveEnvVars(
    [...store.environments()],
    store.activeEnvironmentId(),
  );
}

function activeEnvironmentName(store: StoreAccess): string | null {
  const activeId = store.activeEnvironmentId();
  return store.environments().find((env) => env.id === activeId)?.name ?? null;
}

export type SendTarget =
  | { ok: true; url: string; host: string | null }
  | { ok: false; error: string };

/**
 * Where a send will really go: variables resolved, then the global base URL
 * prepended to a relative address, exactly as the Send button does. The card
 * host and `send_request` both read this, so they can never disagree (HH-M05).
 */
export function resolveSendTarget(
  request: Pick<RequestModel, "url">,
  store: StoreAccess,
): SendTarget {
  const resolved = interpolateVariables(request.url, activeVariables(store));
  const baseUrl = useSettingsStore.getState().globalBaseUrl;
  if (!URL_SCHEME_PREFIX.test(resolved.trim()) && !baseUrl.trim()) {
    return { ok: false, error: NO_BASE_URL };
  }
  const url = prependGlobalBaseUrl(resolved, baseUrl);
  if (!hasAllowedScheme(url)) return { ok: false, error: SCHEME_REFUSED };
  return { ok: true, url, host: hostOf(url) };
}

/** Describes where a request will really go, from live state, never from model text. */
function describeSend(request: RequestModel, store: StoreAccess) {
  const target = resolveSendTarget(request, store);
  const host = target.ok ? target.host : null;
  const lastUrl = store.lastResponseFor(request.id)?.url;
  const previousHost = lastUrl ? hostOf(lastUrl) : null;
  return { host, previousHost, environment: activeEnvironmentName(store) };
}

/**
 * Script logs can print values the script just wrote, which the turn's redact
 * context predates; secrets are re-read from the live environments first.
 */
function redactScriptsReport(
  scripts: SendScriptsReport,
  store: StoreAccess,
  redact: RedactContext,
): SendScriptsReport {
  return redactDeep(
    scripts,
    buildRedactContext([...store.environments()], redact.shareValues),
  );
}

/** The send card shows the scripts in full when Relay wrote them in this conversation. */
function relayScriptDetail(request: RequestModel): Partial<ConfirmPreview> {
  if (!relayChangedScriptsInActiveThread(request.id)) return {};
  const present = (script: string) => (script.trim() ? script : null);
  return {
    detail: scriptsDetail(
      present(request.preScript),
      present(request.postScript),
    ),
  };
}

/**
 * Variables the saved request needs that the active environment cannot fill.
 * A pre-request script may set them at send time, so a request that has one is
 * left to the send-time check instead of being refused here.
 */
function unresolvedBeforeSend(
  request: RequestModel,
  store: StoreAccess,
): string[] {
  if (request.preScript.trim()) return [];
  const vars = activeVariables(store);
  const settings = useSettingsStore.getState();
  const { unresolvedVars } = resolveHttpRequestTemplate(
    {
      url: request.url,
      headers: request.headers,
      params: request.params,
      body: request.body,
      auth: request.auth,
      globalHeaders: settings.globalHeaders,
      globalBaseUrl: settings.globalBaseUrl,
    },
    (text) => interpolateVariables(text, vars),
  );
  return unresolvedVars;
}

const NO_ASSERTIONS = "this request has no assertions configured";

/** The assertion part of a send result; expected and actual values are response content, so they are redacted. */
export function describeAssertionReport(
  report: AssertionReport | undefined,
  redact: RedactContext,
) {
  if (!report || report.entries.length === 0) {
    return { configured: false, message: NO_ASSERTIONS };
  }
  const passed = report.entries.filter((entry) => entry.passed).length;
  return {
    configured: true,
    passed,
    failed: report.entries.length - passed,
    skipped: report.skipped,
    results: report.entries.map(({ id: _id, ...entry }) => ({
      ...entry,
      expected: entry.expected && redactValue(entry.expected, redact),
      actual: entry.actual && redactValue(entry.actual, redact),
    })),
  };
}

const sendRequest: ToolImpl<"send_request"> = {
  name: "send_request",
  refs: ({ requestId }) => [{ kind: "request", id: requestId }],
  // Refuse before the Approve card: approving a send that cannot resolve wastes
  // the user's click and only then reports the missing variable.
  validate: ({ requestId }, { store, sendCapReached }) => {
    if (sendCapReached) return SEND_CAP_REACHED_ERROR;
    const request = store.requests().find((item) => item.id === requestId);
    const missing = request ? unresolvedBeforeSend(request, store) : [];
    return missing.length > 0
      ? `${UNRESOLVED_VARIABLES_PREFIX}${missing.join(
          ", ",
        )}${NOTHING_SENT_SUFFIX}`
      : null;
  },
  describe: ({ requestId }, store): ConfirmPreview => {
    const request = store.requests().find((item) => item.id === requestId);
    if (!request) {
      return { action: "send", severity: "caution", targets: [], count: 0 };
    }
    const { host, previousHost, environment } = describeSend(request, store);
    const hostDiffers = previousHost !== null && host !== previousHost;
    return {
      action: "send",
      severity: "caution",
      targets: [request.name],
      count: 1,
      method: request.method,
      host: host ?? undefined,
      ...(hostDiffers ? { previousHost: previousHost ?? undefined } : {}),
      hostDiffers,
      environment,
      ...relayScriptDetail(request),
    };
  },
  run: async (
    { requestId },
    { network, signal, redact, store, write, navigate },
  ) => {
    if (!network) return fail(NETWORK_UNAVAILABLE);
    const saved = store.requests().find((item) => item.id === requestId);
    // An environment variable can turn a safe-looking template into file: or javascript:.
    const target = saved ? resolveSendTarget(saved, store) : null;
    if (target && !target.ok) return fail(target.error);
    if (saved) focusRequestTab(write?.writer, saved, navigate);
    try {
      const { response, scripts, assertions } = await network.send(
        requestId,
        signal,
      );
      return {
        ok: true,
        data: {
          requestId,
          untrusted: true,
          notice: UNTRUSTED_NOTICE,
          ...describeResponseSummary(response, redact),
          body: describeBody(response, redact, requestId),
          scripts: redactScriptsReport(scripts, store, redact),
          assertions: describeAssertionReport(assertions, redact),
        },
      };
    } catch (error) {
      if (signal?.aborted) return fail(STOPPED);
      return fail(scrubbedMessage(error, "the request failed", redact));
    }
  },
};

function chainNodeName(store: StoreAccess, nodeId: string): string {
  return store.requests().find((item) => item.id === nodeId)?.name ?? nodeId;
}

function chainHasNode(
  store: StoreAccess,
  chainId: string,
  nodeId: string,
): boolean {
  const chain = store.chains().find((item) => item.id === chainId);
  return (
    chain !== undefined &&
    (chain.nodeIds.includes(nodeId) ||
      chain.blocks.some((block) => block.id === nodeId))
  );
}

const runChainTool: ToolImpl<"run_chain"> = {
  name: "run_chain",
  refs: ({ chainId }) => [{ kind: "chain", id: chainId }],
  describe: ({ chainId, fromNodeId }, store): ConfirmPreview => {
    const chain = store.chains().find((item) => item.id === chainId);
    return {
      action: "run",
      severity: "caution",
      targets: chain ? [chain.name] : [],
      count: chain ? 1 : 0,
      ...(chain ? { stepCount: chain.nodeIds.length } : {}),
      environment: activeEnvironmentName(store),
      ...(fromNodeId ? { fromNode: chainNodeName(store, fromNodeId) } : {}),
    };
  },
  run: async (
    { chainId, fromNodeId },
    { store, network, signal, redact, navigate },
  ) => {
    if (!network) return fail(NETWORK_UNAVAILABLE);
    if (fromNodeId && !chainHasNode(store, chainId, fromNodeId)) {
      return fail(`node not found: ${fromNodeId}`);
    }
    showChainRun(chainId, navigate);
    const controller = signal ?? new AbortController().signal;
    try {
      const report = await network.runChain({
        chainId,
        fromNodeId,
        signal: controller,
      });
      const failed = report.failed.map((step) => ({
        ...step,
        error: redactValue(step.error, redact),
      }));
      return {
        ok: true,
        data: { chainId, untrusted: true, ...report, failed },
      };
    } catch (error) {
      if (controller.aborted) return fail(STOPPED);
      return fail(scrubbedMessage(error, "the chain failed", redact));
    }
  },
};

export const networkTools = [sendRequest, runChainTool] as const;

/* ------------------------------ production port ----------------------------- */

function requireRequest(requestId: string): RequestModel {
  const request = useCollectionsStore
    .getState()
    .requests.find((item) => item.id === requestId);
  if (!request)
    throw new Error(requestNotFound(createZustandStoreAccess(), requestId));
  return request;
}

/**
 * Runs the pre-request script, then resolves the result with the shared
 * resolver exactly as the Send button does. Throws when a variable is still
 * unresolved or the script pointed the request at a refused scheme.
 */
function prepareSavedRequest(request: RequestModel) {
  // The store resolver reads live state, so a pre-script's env write is seen.
  const resolve = useEnvironmentsStore.getState().resolveVariables;
  const settings = useSettingsStore.getState();
  const pre = runPreRequestScript({
    script: request.preScript,
    request,
    resolve,
    run: runScriptOnActiveEnv,
  });
  const { resolvedRequest, unresolvedVars } = resolveHttpRequestTemplate(
    {
      ...pre.fields,
      params: request.params,
      auth: request.auth,
      globalHeaders: settings.globalHeaders,
      globalBaseUrl: settings.globalBaseUrl,
    },
    resolve,
  );
  if (unresolvedVars.length > 0) {
    throw new Error(
      `${UNRESOLVED_VARIABLES_PREFIX}${unresolvedVars.join(", ")}`,
    );
  }
  // A pre-request script can rewrite the URL, so the scheme is checked again here.
  if (!hasAllowedScheme(resolvedRequest.url)) throw new Error(SCHEME_REFUSED);
  return { resolvedRequest, preResult: pre.result };
}

/** The response goes where the Send button puts it: the request's tab and history. */
async function sendSavedRequest(
  requestId: string,
  signal?: AbortSignal,
): Promise<SendOutcome> {
  const request = requireRequest(requestId);
  const settings = useSettingsStore.getState();
  // Saved scripts run like a manual Send; Relay-written ones are shown on the card first.
  const { resolvedRequest, preResult } = prepareSavedRequest(request);
  const response = await runRequest(
    {
      method: request.method,
      url: resolvedRequest.url,
      headers: resolvedRequest.headers,
      body: resolvedRequest.body,
      auth: resolvedRequest.auth,
      sslVerify: request.sslVerify ?? settings.sslVerify,
      followRedirects: request.followRedirects ?? settings.followRedirects,
      timeoutMs: request.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    },
    signal,
  );
  const postResult = runPostResponseScript({
    script: request.postScript,
    response,
    run: runScriptOnActiveEnv,
  });
  const consoleLines = [preResult, postResult].flatMap((result) =>
    result ? scriptConsoleLines(result) : [],
  );
  const assertions = request.assertions?.length
    ? await evaluateAssertionsForReport(request.assertions, response)
    : undefined;
  recordSentResponse({
    request,
    url: resolvedRequest.url,
    response,
    scriptLogs: consoleLines,
    assertionResults: assertions?.results,
  });
  return {
    response,
    assertions,
    scripts: {
      ...(preResult ? { pre: toScriptPhaseReport(preResult) } : {}),
      ...(postResult ? { post: toScriptPhaseReport(postResult) } : {}),
    },
  };
}

/** Shows the response and script console in the request's tab and adds a history entry. */
function recordSentResponse({
  request,
  url,
  response,
  scriptLogs,
  assertionResults,
}: {
  request: RequestModel;
  url: string;
  response: ResponseData;
  scriptLogs: string[];
  assertionResults?: AssertionResult[];
}): void {
  const tabId = createZustandWorkspaceWriter().openRequest(request);
  const responses = useResponseStore.getState();
  responses.setResponse(tabId, response);
  responses.setScriptLogs(tabId, scriptLogs);
  if (assertionResults) responses.setAssertionResults(tabId, assertionResults);
  const tab = useTabsStore
    .getState()
    .tabs.find((item) => item.tabId === tabId && item.type === "http");
  if (tab?.type !== "http") return;
  useHistoryStore.getState().addEntry({
    id: generateId(),
    method: request.method,
    url,
    status: response.status,
    duration: response.duration,
    size: response.size,
    timestamp: response.timestamp,
    request: tab,
    response,
  });
}

function emptyCounts(): RunCounts {
  return { passed: 0, failed: 0, skipped: 0, aborted: 0 };
}

const COUNT_KEY: Partial<Record<ChainNodeState, keyof RunCounts>> = {
  passed: "passed",
  failed: "failed",
  skipped: "skipped",
  aborted: "aborted",
};

function finalStatus(signal: AbortSignal, counts: RunCounts): RunStatus {
  if (signal.aborted) return "stopped";
  return counts.failed > 0 ? "failed" : "passed";
}

/** Runs a chain through the same store entry points as the chain page's Run button. */
async function runSavedChain({
  chainId,
  fromNodeId,
  signal,
}: {
  chainId: string;
  fromNodeId: string | null;
  signal: AbortSignal;
}): Promise<ChainRunReport> {
  const chains = useChainStore.getState().chains;
  const chain = chains[chainId];
  if (!chain)
    throw new Error(chainNotFound(createZustandStoreAccess(), chainId));
  const runs = useChainRunStore.getState();
  if (runs.abortControllers[chainId])
    throw new Error("the chain is already running");

  const all = useCollectionsStore.getState().requests;
  const requests = chain.nodeIds
    .map((id) => all.find((item) => item.id === id))
    .filter((item): item is RequestModel => item !== undefined);
  const fullGraph = graphFromBlocks(chain.blocks, requests, chain.edges);
  let graph = fullGraph;
  if (fromNodeId) {
    const order = buildExecutionOrder(
      requests,
      chain.edges,
      controlFlowNodeIds(fullGraph),
    );
    const ids = sliceChain(order, fromNodeId, "fromHere");
    if (!ids) throw new Error(`node not found: ${fromNodeId}`);
    graph = filterGraphByNodeIds(fullGraph, ids);
  }

  const resolveSubChainGraph = (
    id: string,
  ): ReferencedChainGraph | undefined => {
    const referenced = chains[id];
    if (!referenced) return undefined;
    const nodes = referenced.nodeIds
      .map((nodeId) => all.find((item) => item.id === nodeId))
      .filter((item): item is RequestModel => item !== undefined);
    return {
      ...graphFromBlocks(referenced.blocks, nodes, referenced.edges),
      nodeAssertions: referenced.nodeAssertions,
    };
  };

  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();

  let liveState: ChainRunState = idleRunState(graphNodeIds(graph));
  const counts = emptyCounts();
  const failed: ChainRunReport["failed"] = [];
  const startedAt = new Map<string, number>();
  runs.setRunState(chainId, liveState);
  runs.startRun(chainId, fromNodeId ? "fromHere" : "full", {
    abortController: controller,
    anchorNodeId: fromNodeId ?? undefined,
  });

  const onUpdate = makeOnUpdate({
    setRunState: (update) => {
      liveState = update(liveState);
      useChainRunStore.getState().setRunState(chainId, liveState);
    },
    onFailed: () => {},
    recordStep: (nodeId, state, data) => {
      const key = stepKey(nodeId, data);
      if (state === "running") startedAt.set(key, Date.now());
      const scoped = resolveScopedGraph(graph, data, resolveSubChainGraph);
      useChainRunStore.getState().recordStep(
        makeRunStep({
          nodeId,
          state,
          data,
          meta: resolveNodeMeta(nodeId, scoped),
          request: scoped.requests.find((item) => item.id === nodeId),
          startedAt: startedAt.get(key) ?? Date.now(),
        }),
      );
      const countKey = COUNT_KEY[state];
      if (!countKey || data.parentStepId) return;
      counts[countKey] += 1;
      if (state === "failed" && failed.length < FAILED_STEPS_MAX) {
        failed.push({
          nodeId,
          label: resolveNodeMeta(nodeId, scoped).label,
          error: (data.error ?? "").slice(0, STEP_ERROR_CHARS),
        });
      }
    },
  });

  try {
    await runChain({
      ...graph,
      nodeAssertions: chain.nodeAssertions,
      resolveVariables: useEnvironmentsStore.getState().resolveVariables,
      // Live reads, so a script's env write reaches every later node.
      getEnvVars: readActiveEnvVars,
      runScript: runScriptOnActiveEnv,
      concurrency: useUIStore.getState().chainConcurrency,
      resolveSubChainGraph,
      onUpdate,
      signal: controller.signal,
    });
  } finally {
    signal.removeEventListener("abort", stop);
    await useChainRunStore
      .getState()
      .finishRun(finalStatus(controller.signal, counts));
  }
  return { status: finalStatus(controller.signal, counts), counts, failed };
}

export function createBrowserNetworkPort(): NetworkPort {
  return { send: sendSavedRequest, runChain: runSavedChain };
}
