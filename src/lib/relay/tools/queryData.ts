import { getRelayEvalHost } from "@/lib/chainEvalHost";
import { CHAIN_ERROR_CODE } from "@/lib/chainRunner/errorCodes";
import { useChainRunStore } from "@/stores/useChainRunStore";
import { useHistoryStore } from "@/stores/useHistoryStore";
import type { ResponseData } from "@/types";
import { stripDelimiters } from "../fence";
import {
  type RedactContext,
  redactDeep,
  redactEnvironment,
  redactHeaders,
  redactUrl,
  redactValue,
} from "../redact";
import type { StoreAccess } from "../storeAccess";
import {
  looksBinary,
  pageEnvelope,
  pageResult,
  parseBodyLines,
  parseJson,
} from "../tokenBudget";
import { requestNotFound } from "./notFound";
import type { ToolImpl, ToolOutcome } from "./registry";
import type { RelayToolInput } from "./schemas";
import {
  describeRequest,
  headerValue,
  UNTRUSTED_NOTICE,
} from "./workspaceRead";

/**
 * `query_data`: the model writes a short pure JS function and deterministic code
 * does the counting, ranking and grouping, instead of chain-of-thought.
 *
 * Security: everything is redacted before it enters the worker and again on the
 * way out, so even if both the Function/eval lockdown and the worker CSP failed,
 * at worst non-secret content could leak. The worker has no store access.
 */

/** Parsed input above this is refused; the model is told to narrow the source. */
export const MAX_INPUT_BYTES = 5 * 1024 * 1024;

/**
 * A speed bump only; the worker CSP is the real control. Rejects the `import` keyword
 * anywhere (not just `import(`), so comment- or newline-split calls such as
 * `import/**\/("https://x")` cannot slip past it.
 */
const FORBIDDEN_CODE = /\bimport\b|\bimportScripts\b/;

type Source = Exclude<RelayToolInput<"query_data">["source"], unknown[]>;

/** What a source gives the sandbox: its data and, for responses, `meta`. */
type Resolved = {
  data: unknown;
  /** One source: its meta. Several sources: one entry per source, in order. */
  meta: ResponseMeta | null | (ResponseMeta | null)[];
};

type ResponseMeta = {
  status: number;
  headers: Record<string, string>;
  durationMs: number;
  sizeBytes: number;
  contentType: string;
  /** True when the stored body was cut short (chain step bodies cap at 256 KB). */
  truncatedAtStorage: boolean;
};

type Resolution = { ok: true; value: Resolved } | { ok: false; error: string };

const fail = (error: string): ToolOutcome => ({ ok: false, error });
const refuse = (error: string): Resolution => ({ ok: false, error });
const resolved = (value: Resolved): Resolution => ({ ok: true, value });

const BINARY_ERROR =
  "binary_body: this body is binary, so only meta is available; query a non-binary source";
const TOO_LARGE_ERROR = `input_too_large: the data is over ${MAX_INPUT_BYTES / (1024 * 1024)} MB; narrow the source (a smaller response, or a workspace entity)`;

/* ----------------------------------- data ----------------------------------- */

/** JSON as parsed JSON, NDJSON or SSE as an array of lines, anything else as text. */
function bodyToData(body: string, contentType: string, redact: RedactContext) {
  const json = parseJson(body);
  if (json !== undefined) return redactDeep(json, redact);
  const lines = parseBodyLines(body, contentType);
  if (lines) return redactDeep(lines.items, redact);
  const text = redactValue(body, redact);
  return { text, lines: text.split("\n") };
}

function metaOf(
  response: ResponseData,
  redact: RedactContext,
  truncatedAtStorage: boolean,
): ResponseMeta {
  return {
    status: response.status,
    headers: redactHeaders(response.headers, redact),
    durationMs: response.duration,
    sizeBytes: response.size,
    contentType: headerValue(response.headers, "content-type"),
    truncatedAtStorage,
  };
}

function fromResponse(
  response: ResponseData,
  redact: RedactContext,
  truncatedAtStorage = false,
): Resolution {
  const contentType = headerValue(response.headers, "content-type");
  if (looksBinary(response.body, contentType)) return refuse(BINARY_ERROR);
  if (response.body.length > MAX_INPUT_BYTES) return refuse(TOO_LARGE_ERROR);
  return resolved({
    data: bodyToData(response.body, contentType, redact),
    meta: metaOf(response, redact, truncatedAtStorage),
  });
}

function findChainStepResponse(runId: string, nodeId: string) {
  const runs = Object.values(useChainRunStore.getState().runs).flat();
  const run = runs.find((candidate) => candidate.id === runId);
  // A loop node records one step per iteration; the last one is the newest.
  return run?.steps.findLast((step) => step.nodeId === nodeId)?.response;
}

function workspaceEntity(
  entity: string,
  store: StoreAccess,
  redact: RedactContext,
): unknown[] {
  if (entity === "requests") {
    return store.requests().map((request) => describeRequest(request, redact));
  }
  if (entity === "collections") {
    return store.collections().map((collection) => ({
      id: collection.id,
      name: collection.name,
      description: collection.description ?? null,
    }));
  }
  if (entity === "environments") {
    return store.environments().map((env) => redactEnvironment(env, redact));
  }
  return useHistoryStore.getState().entries.map((entry) => ({
    id: entry.id,
    requestId: entry.request.requestId ?? null,
    method: entry.method,
    url: redactUrl(entry.url, redact),
    status: entry.status,
    durationMs: entry.duration,
    sizeBytes: entry.size,
    timestamp: entry.timestamp,
  }));
}

function resolveWorkspace(
  entity: string,
  store: StoreAccess,
  redact: RedactContext,
): Resolution {
  const data = workspaceEntity(entity, store, redact);
  if (JSON.stringify(data).length > MAX_INPUT_BYTES) {
    return refuse(TOO_LARGE_ERROR);
  }
  return resolved({ data, meta: null });
}

function resolveSource(
  source: Source,
  store: StoreAccess,
  redact: RedactContext,
): Resolution {
  const { kind, requestId, entryId, runId, nodeId, entity } = source;
  if (kind === "response") {
    if (!requestId) return refuse("source response needs requestId");
    const response = store.lastResponseFor(requestId);
    if (response) return fromResponse(response, redact);
    return refuse(
      store.requests().some((request) => request.id === requestId)
        ? `no stored response for ${requestId}; send the request first`
        : requestNotFound(store, requestId),
    );
  }
  if (kind === "history") {
    if (!entryId) return refuse("source history needs entryId");
    const entry = useHistoryStore
      .getState()
      .entries.find((candidate) => candidate.id === entryId);
    return entry
      ? fromResponse(entry.response, redact)
      : refuse(`history entry not found: ${entryId}; use list_history`);
  }
  if (kind === "chainStep") {
    if (!runId || !nodeId)
      return refuse("source chainStep needs runId and nodeId");
    const response = findChainStepResponse(runId, nodeId);
    return response
      ? fromResponse(response, redact, response.truncated === true)
      : refuse(`no stored response for run ${runId}, node ${nodeId}`);
  }
  if (!entity) return refuse("source workspace needs entity");
  return resolveWorkspace(entity, store, redact);
}

/* ---------------------------------- running --------------------------------- */

/** The user's function body runs inside this expression, so `return` works and `data` and `meta` are bound. */
const wrapCode = (code: string) =>
  `(function (data, meta) {\n${code}\n}).call(undefined, data.data, data.meta)`;

function sanitize(value: unknown): unknown {
  if (typeof value === "string") return stripDelimiters(value);
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, sanitize(item)]),
    );
  }
  return value;
}

type Failure = { error: string; errorCode?: string };

function describeFailure(failure: Failure): string {
  if (failure.errorCode === CHAIN_ERROR_CODE.EVALUATE_TIMEOUT) {
    return "timeout: the code ran longer than the limit and was stopped; make it cheaper or narrow the source";
  }
  if (failure.errorCode === CHAIN_ERROR_CODE.EVALUATE_TERMINATED) {
    return "terminated: another query_data call timed out and stopped this one; call it again";
  }
  return `code_error: ${failure.error}`;
}

const RETURN_HINT =
  "code returned undefined: code is a function body, so end it with `return <answer>`";

function shapeOutput(
  output: unknown,
  options: { offset: number; limit?: number },
): ToolOutcome {
  if (output === undefined) return fail(RETURN_HINT);
  const base = { untrusted: true, notice: UNTRUSTED_NOTICE };
  if (!Array.isArray(output))
    return { ok: true, data: { ...base, result: output } };
  const page = pageResult(output, { offset: options.offset });
  const shown = Math.min(page.shown, options.limit ?? page.shown);
  return {
    ok: true,
    data: {
      ...base,
      ...pageEnvelope(page.total, page.offset, shown),
      rows: page.rows.slice(0, shown),
    },
  };
}

function resolveAll(
  sources: Source[],
  store: StoreAccess,
  redact: RedactContext,
): Resolution {
  const items: Resolved[] = [];
  for (const source of sources) {
    const result = resolveSource(source, store, redact);
    if (!result.ok) return result;
    items.push(result.value);
  }
  const [only] = items;
  return resolved(
    sources.length === 1
      ? only
      : {
          data: items.map((item) => item.data),
          meta: items.map((item) => item.meta as ResponseMeta | null),
        },
  );
}

const queryDataTool: ToolImpl<"query_data"> = {
  name: "query_data",
  validate: ({ code }) =>
    FORBIDDEN_CODE.test(code)
      ? "code may not contain the word import anywhere, even in strings or comments (no import() or importScripts); to match the text, build it from parts such as 'imp' + 'ort'"
      : null,
  run: async ({ source, code, offset, limit }, { store, redact }) => {
    const sources = Array.isArray(source) ? source : [source];
    const input = resolveAll(sources, store, redact);
    if (!input.ok) return fail(input.error);
    const result = await getRelayEvalHost().run({
      code: wrapCode(code),
      data: input.value,
      inputs: {},
      env: {},
    });
    if ("error" in result) return fail(describeFailure(result));
    return shapeOutput(sanitize(redactDeep(result.output, redact)), {
      offset: offset ?? 0,
      limit: limit ?? undefined,
    });
  },
};

export const queryDataTools = [queryDataTool] as const;
