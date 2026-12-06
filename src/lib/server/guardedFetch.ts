import type { ClientRequest, IncomingMessage, RequestOptions } from "node:http";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  bareHostname,
  createGuardedLookup,
  parsePublicHttpUrl,
  type ResolveAll,
  resolveAll,
  resolvePublicAddresses,
  SsrfRejection,
  type SsrfRejectionCode,
} from "@/lib/server/ssrfGuard";

/** Specs past this size are almost certainly not something a user meant to import. */
export const GUARDED_FETCH_MAX_BYTES = 10 * 1024 * 1024;
/** One deadline for every redirect hop plus the body download. */
export const GUARDED_FETCH_TIMEOUT_MS = 15_000;
export const GUARDED_FETCH_MAX_REDIRECTS = 5;

const USER_AGENT = "Requestr-Import/1.0";
const ACCEPT =
  "application/json, application/yaml, text/yaml, text/plain;q=0.9, */*;q=0.5";
const HTTP_REDIRECT_MIN = 300;
const HTTP_REDIRECT_MAX = 399;
const HTTP_ERROR_MIN = 400;
const BYTES_PER_MB = 1024 * 1024;

export type GuardedFetchErrorCode =
  | SsrfRejectionCode
  | "UPSTREAM_HTTP"
  | "TOO_LARGE"
  | "TIMEOUT"
  | "TOO_MANY_REDIRECTS"
  | "NETWORK_ERROR";

export type GuardedFetchSuccess = { ok: true; text: string; finalUrl: string };
export type GuardedFetchFailure = {
  ok: false;
  code: GuardedFetchErrorCode;
  message: string;
  upstreamStatus?: number;
};
export type GuardedFetchResult = GuardedFetchSuccess | GuardedFetchFailure;

export type GuardedFetchLimits = {
  maxBytes: number;
  timeoutMs: number;
  maxRedirects: number;
};

export type RequestFn = (url: URL, options: RequestOptions) => ClientRequest;

export type GuardedFetchDeps = {
  resolve?: ResolveAll;
  /** Overrides the http/https `request` picked from the URL scheme (tests). */
  request?: RequestFn;
};

const DEFAULT_LIMITS: GuardedFetchLimits = {
  maxBytes: GUARDED_FETCH_MAX_BYTES,
  timeoutMs: GUARDED_FETCH_TIMEOUT_MS,
  maxRedirects: GUARDED_FETCH_MAX_REDIRECTS,
};

class TooLargeError extends Error {
  constructor(maxBytes: number) {
    super(
      `The file is larger than the ${formatMegabytes(maxBytes)} import limit.`,
    );
    this.name = "TooLargeError";
  }
}

class UpstreamHttpError extends Error {
  readonly status: number;

  constructor(status: number, statusText: string) {
    super(
      `The server responded with ${status}${statusText ? ` ${statusText}` : ""}.`,
    );
    this.name = "UpstreamHttpError";
    this.status = status;
  }
}

class TooManyRedirectsError extends Error {
  constructor(maxRedirects: number) {
    super(`The URL redirected more than ${maxRedirects} times.`);
    this.name = "TooManyRedirectsError";
  }
}

function formatMegabytes(bytes: number): string {
  return `${Math.round((bytes / BYTES_PER_MB) * 10) / 10} MB`;
}

type HopContext = {
  limits: GuardedFetchLimits;
  signal: AbortSignal;
  resolve: ResolveAll;
  request?: RequestFn;
};

function pickRequest(url: URL, override?: RequestFn): RequestFn {
  if (override) return override;
  return url.protocol === "https:" ? httpsRequest : httpRequest;
}

function openResponse(url: URL, ctx: HopContext): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = pickRequest(url, ctx.request)(url, {
      method: "GET",
      headers: {
        "user-agent": USER_AGENT,
        accept: ACCEPT,
        // node:http does not decompress, and counting raw bytes keeps the cap honest.
        "accept-encoding": "identity",
      },
      lookup: createGuardedLookup(ctx.resolve),
      signal: ctx.signal,
    });
    req.once("response", resolve);
    req.once("error", reject);
    req.end();
  });
}

/** Streams the body, counting bytes as they arrive; Content-Length is never trusted. */
function readCappedBody(
  res: IncomingMessage,
  { limits, signal }: HopContext,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    const fail = (error: Error) => {
      res.destroy();
      reject(error);
    };
    signal.addEventListener("abort", () => fail(new Error("aborted")), {
      once: true,
    });
    res.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > limits.maxBytes) {
        fail(new TooLargeError(limits.maxBytes));
        return;
      }
      chunks.push(chunk);
    });
    res.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    res.once("error", fail);
  });
}

/** DNS lookups ignore AbortSignal, so race them against the deadline. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("aborted"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function isRedirect(res: IncomingMessage): boolean {
  const status = res.statusCode ?? 0;
  return (
    status >= HTTP_REDIRECT_MIN &&
    status <= HTTP_REDIRECT_MAX &&
    Boolean(res.headers.location)
  );
}

async function followHops(
  start: URL,
  ctx: HopContext,
): Promise<GuardedFetchSuccess> {
  let url = start;
  for (let hop = 0; hop <= ctx.limits.maxRedirects; hop += 1) {
    // Fail fast with a clear error; the socket lookup re-checks and pins the address.
    await untilAborted(
      resolvePublicAddresses(bareHostname(url), ctx.resolve),
      ctx.signal,
    );
    const res = await openResponse(url, ctx);
    if (isRedirect(res)) {
      res.destroy();
      url = parsePublicHttpUrl(res.headers.location ?? "", url);
      continue;
    }
    const status = res.statusCode ?? 0;
    if (status >= HTTP_ERROR_MIN) {
      res.destroy();
      throw new UpstreamHttpError(status, res.statusMessage ?? "");
    }
    const text = await readCappedBody(res, ctx);
    return { ok: true, text, finalUrl: url.toString() };
  }
  throw new TooManyRedirectsError(ctx.limits.maxRedirects);
}

function errnoCode(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error) {
    const { code } = error as { code: unknown };
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

const UNRESOLVED_HOST_CODES: ReadonlySet<string> = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
]);

function toFailure(
  error: unknown,
  timedOut: boolean,
  limits: GuardedFetchLimits,
): GuardedFetchFailure {
  if (error instanceof SsrfRejection)
    return { ok: false, code: error.code, message: error.message };
  if (error instanceof TooLargeError)
    return { ok: false, code: "TOO_LARGE", message: error.message };
  if (error instanceof UpstreamHttpError) {
    return {
      ok: false,
      code: "UPSTREAM_HTTP",
      message: error.message,
      upstreamStatus: error.status,
    };
  }
  if (error instanceof TooManyRedirectsError) {
    return { ok: false, code: "TOO_MANY_REDIRECTS", message: error.message };
  }
  if (timedOut) {
    return {
      ok: false,
      code: "TIMEOUT",
      message: `The server took longer than ${limits.timeoutMs / 1000} seconds to respond.`,
    };
  }
  const code = errnoCode(error);
  if (code && UNRESOLVED_HOST_CODES.has(code)) {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      message: "That host name couldn't be found.",
    };
  }
  const detail = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    code: "NETWORK_ERROR",
    message: `Couldn't reach the server (${detail}).`,
  };
}

/**
 * GETs a user-supplied URL behind the SSRF guard: http(s) only, every DNS
 * answer must be public, each redirect hop is re-validated, the body is capped
 * by streamed bytes and one deadline covers the whole exchange.
 */
export async function guardedFetchText(
  rawUrl: string,
  limits: Partial<GuardedFetchLimits> = {},
  deps: GuardedFetchDeps = {},
): Promise<GuardedFetchResult> {
  const resolved: GuardedFetchLimits = { ...DEFAULT_LIMITS, ...limits };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), resolved.timeoutMs);
  const ctx: HopContext = {
    limits: resolved,
    signal: controller.signal,
    resolve: deps.resolve ?? resolveAll,
    request: deps.request,
  };
  try {
    return await followHops(parsePublicHttpUrl(rawUrl), ctx);
  } catch (error) {
    return toFailure(error, controller.signal.aborted, resolved);
  } finally {
    clearTimeout(timer);
  }
}
