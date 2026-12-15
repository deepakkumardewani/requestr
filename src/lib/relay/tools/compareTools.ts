import {
  computeHealthMetrics,
  computeLatencyTrend,
  MIN_ENTRIES_FOR_METRICS,
} from "@/lib/healthMonitor";
import type { AuthConfig, KVPair, RequestModel } from "@/types";
import {
  REDACTED,
  type RedactContext,
  redactBody,
  redactHeaders,
  redactUrl,
  redactValue,
} from "../redact";
import { requestNotFound } from "./notFound";
import type { ToolImpl, ToolOutcome } from "./registry";

/** Read-only comparison of two saved requests and endpoint health from stored history. */

const fail = (error: string): ToolOutcome => ({ ok: false, error });
const ok = (data: unknown): ToolOutcome => ({ ok: true, data });

/** Most differences listed, so two huge requests cannot flood the model. */
const DIFFERENCES_MAX = 60;
const VALUE_MAX_CHARS = 200;
const SAME_REQUEST = "a and b are the same request: give two different ids";

type Difference = { field: string; a: string | null; b: string | null };

const clip = (text: string) =>
  text.length > VALUE_MAX_CHARS ? `${text.slice(0, VALUE_MAX_CHARS)}…` : text;

/** Enabled rows by lower-case key, with secret-looking values masked. */
function rowMap(rows: readonly KVPair[], redact: RedactContext) {
  return new Map(
    redactHeaders(
      rows.filter((row) => row.enabled),
      redact,
    ).map((row) => [row.key.toLowerCase(), clip(row.value)]),
  );
}

function diffRows(
  field: string,
  a: readonly KVPair[],
  b: readonly KVPair[],
  redact: RedactContext,
): Difference[] {
  const left = rowMap(a, redact);
  const right = rowMap(b, redact);
  return [...new Set([...left.keys(), ...right.keys()])]
    .filter((key) => left.get(key) !== right.get(key))
    .map((key) => ({
      field: `${field} ${key}`,
      a: left.get(key) ?? null,
      b: right.get(key) ?? null,
    }));
}

/** Auth reduced to what may be shown: its type and non-secret names; every secret reads `[redacted]`. */
function describeAuth(auth: AuthConfig, redact: RedactContext): string {
  switch (auth.type) {
    case "bearer":
      return `bearer ${REDACTED}`;
    case "basic":
      return `basic ${redactValue(auth.username, redact)}:${REDACTED}`;
    case "api-key":
      return `api-key ${auth.key} in ${auth.addTo} ${REDACTED}`;
    default:
      return auth.type;
  }
}

function scalarDiff(field: string, a: string, b: string): Difference[] {
  return a === b ? [] : [{ field, a: clip(a), b: clip(b) }];
}

export function compareRequestModels(
  a: RequestModel,
  b: RequestModel,
  redact: RedactContext,
): Difference[] {
  return [
    ...scalarDiff("method", a.method, b.method),
    ...scalarDiff("url", redactUrl(a.url, redact), redactUrl(b.url, redact)),
    ...diffRows("header", a.headers, b.headers, redact),
    ...diffRows("param", a.params, b.params, redact),
    ...scalarDiff("body type", a.body.type, b.body.type),
    ...scalarDiff(
      "body",
      redactBody(a.body.content, redact),
      redactBody(b.body.content, redact),
    ),
    ...scalarDiff(
      "auth",
      describeAuth(a.auth, redact),
      describeAuth(b.auth, redact),
    ),
  ];
}

const compareRequests: ToolImpl<"compare_requests"> = {
  name: "compare_requests",
  refs: ({ a, b }) => [
    { kind: "request", id: a },
    { kind: "request", id: b },
  ],
  validate: ({ a, b }) => (a === b ? SAME_REQUEST : null),
  run: ({ a, b }, { store, redact }) => {
    const requests = store.requests();
    const left = requests.find((item) => item.id === a);
    const right = requests.find((item) => item.id === b);
    if (!left) return fail(requestNotFound(store, a));
    if (!right) return fail(requestNotFound(store, b));
    const differences = compareRequestModels(left, right, redact);
    if (differences.length === 0) {
      return ok({ a: left.name, b: right.name, identical: true });
    }
    return ok({
      a: left.name,
      b: right.name,
      identical: false,
      differences: differences.slice(0, DIFFERENCES_MAX),
      truncated: differences.length > DIFFERENCES_MAX,
    });
  },
};

const getEndpointHealth: ToolImpl<"get_endpoint_health"> = {
  name: "get_endpoint_health",
  refs: ({ requestId }) => [{ kind: "request", id: requestId }],
  run: ({ requestId }, { store }) => {
    const request = store.requests().find((item) => item.id === requestId);
    if (!request) return fail(requestNotFound(store, requestId));
    const entries = [...store.historyFor(requestId)];
    const metrics = computeHealthMetrics(entries);
    if (!metrics) {
      return ok({
        requestId,
        enoughData: false,
        entryCount: entries.length,
        message: `not enough data: ${entries.length} stored send${entries.length === 1 ? "" : "s"}, at least ${MIN_ENTRIES_FOR_METRICS} are needed`,
      });
    }
    return ok({
      requestId,
      enoughData: true,
      entryCount: metrics.entryCount,
      successRatePercent: metrics.successRate,
      errorRatePercent: 100 - metrics.successRate,
      p50Ms: metrics.p50,
      p95Ms: metrics.p95,
      lastStatus: metrics.lastStatus,
      latencyTrend: computeLatencyTrend(entries)?.trend ?? null,
    });
  },
};

export const compareTools = [compareRequests, getEndpointHealth] as const;
