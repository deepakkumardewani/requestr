import { explainError } from "@/lib/errorExplainer";
import { parseTimingHeaders } from "@/lib/timingParser";
import type { RequestModel, ResponseData } from "@/types";
import { type RedactContext, redactBody, redactUrl } from "../redact";
import type { StoreAccess } from "../storeAccess";
import type { ToolImpl, ToolOutcome } from "./registry";
import {
  describeBody,
  describeResponseSummary,
  UNTRUSTED_NOTICE,
} from "./workspaceRead";

/**
 * explain_response: a read-only wrap of `errorExplainer` and `timingParser`.
 * It sends nothing; the body is redacted, size-capped and fenced as untrusted
 * data before the model sees it.
 */

const ok = (data: unknown): ToolOutcome => ({ ok: true, data });
const fail = (error: string): ToolOutcome => ({ ok: false, error });

/** Body text scanned for hints; a larger body adds no signal and costs time. */
const HINT_SCAN_CHARS = 100_000;
const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_REDIRECT_MIN = 300;
const NO_RESPONSE_MESSAGE =
  "this request has no response yet: it was not sent in this session. Ask the user whether to send it, then explain the result.";
const NETWORK_ERROR_MESSAGE =
  "the request got no HTTP response (status 0): it failed before the server answered, for example a DNS, TLS, connection or timeout error, or the host is unreachable. Check the URL and host, the network or proxy, the SSL setting and the timeout.";
const OUT_OF_RANGE = (index: number, count: number) =>
  `historyIndex ${index} is out of range: this request has ${count} history ${count === 1 ? "entry" : "entries"} (0 is the newest)`;

const GENERIC_BY_CLASS: Record<string, { title: string; cause: string }> = {
  "2": {
    title: "Success",
    cause: "The server accepted and handled the request.",
  },
  "3": {
    title: "Redirect",
    cause:
      "The server points to another URL; the Location header says where. Check the follow-redirects setting if the redirect was not followed.",
  },
  "4": {
    title: "Client error",
    cause:
      "The server rejected the request as invalid, unauthorized or not allowed. Check the URL, auth, headers and body.",
  },
  "5": {
    title: "Server error",
    cause:
      "The server failed while handling a valid-looking request. Retry later or check the server logs.",
  },
};

function headerValue(
  headers: Record<string, string>,
  name: string,
): string | undefined {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key === undefined ? undefined : headers[key];
}

function statusExplanation(response: ResponseData, redact: RedactContext) {
  const hints = explainError(
    response.status,
    redactBody(response.body, redact).slice(0, HINT_SCAN_CHARS).toLowerCase(),
  );
  if (hints) {
    return {
      title: hints.title,
      cause: hints.cause,
      suggestions: hints.suggestions,
      bodyHints: hints.matchedHints,
    };
  }
  const generic = GENERIC_BY_CLASS[String(response.status)[0]];
  return {
    title: `${response.status} ${response.statusText}`.trim(),
    cause: generic?.cause ?? "Unrecognized status code.",
    suggestions: [] as string[],
    bodyHints: [] as string[],
  };
}

function timingOf(response: ResponseData) {
  const measured =
    response.timing !== undefined || "x-timing-ttfb" in response.headers;
  const timing =
    response.timing ?? parseTimingHeaders(response.headers, response.duration);
  return {
    ttfbMs: timing.ttfb,
    downloadMs: timing.download,
    totalMs: timing.total,
    estimated: !measured,
  };
}

/** What the request sends for auth and headers: names and types only, never values. */
function requestChecklist(request: RequestModel | undefined) {
  if (!request) return null;
  return {
    authType: request.auth.type,
    headerNames: request.headers
      .filter((header) => header.enabled)
      .map((header) => header.key),
    hasBody: request.body.type !== "none",
  };
}

function facts(response: ResponseData, redact: RedactContext) {
  const location = headerValue(response.headers, "location");
  return {
    ...describeResponseSummary(response, redact),
    redirect:
      response.status >= HTTP_REDIRECT_MIN &&
      response.status < HTTP_CLIENT_ERROR_MIN &&
      location
        ? { location: redactUrl(location, redact) }
        : null,
    timing: timingOf(response),
  };
}

function pickResponse(
  store: StoreAccess,
  requestId: string,
  historyIndex: number | null,
): ResponseData | ToolOutcome | null {
  if (historyIndex === null) return store.lastResponseFor(requestId);
  const history = store.historyFor(requestId);
  const entry = history[historyIndex];
  return entry
    ? entry.response
    : fail(OUT_OF_RANGE(historyIndex, history.length));
}

const isOutcome = (value: ResponseData | ToolOutcome): value is ToolOutcome =>
  "ok" in value;

const explainResponseTool: ToolImpl<"explain_response"> = {
  name: "explain_response",
  refs: ({ requestId }) => [{ kind: "request", id: requestId }],
  run: ({ requestId, historyIndex }, { store, redact }) => {
    const picked = pickResponse(store, requestId, historyIndex);
    if (picked && isOutcome(picked)) return picked;
    if (!picked) return ok({ available: false, message: NO_RESPONSE_MESSAGE });
    const request = store.requests().find((item) => item.id === requestId);
    const base = {
      available: true,
      requestId,
      untrusted: true,
      notice: UNTRUSTED_NOTICE,
      request: requestChecklist(request),
    };
    if (picked.status === 0) {
      return ok({
        ...base,
        networkError: true,
        message: NETWORK_ERROR_MESSAGE,
        durationMs: picked.duration,
      });
    }
    return ok({
      ...base,
      ...facts(picked, redact),
      explanation: statusExplanation(picked, redact),
      body: describeBody(picked, redact, requestId),
    });
  },
};

export const explainResponseTools = [explainResponseTool] as const;
