import {
  scriptGlobalReplacement,
  undefinedGlobalMessage,
  undefinedNameFromMessage,
} from "@/lib/scriptHints";
import { generateId } from "@/lib/utils";
import type { BodyConfig, HttpMethod, KVPair } from "@/types";

export type ScriptPhase = "pre" | "post";

export type ScriptRequestContext = {
  url: string;
  headers: KVPair[];
  method: HttpMethod;
  body: BodyConfig;
};

export type ScriptResponseContext = {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
};

/** Read-only view of the active environment (`key → value`) the script starts with. */
export type ScriptEnvSnapshot = Readonly<Record<string, string>>;

export type ScriptEnvWrite = { key: string; value: string };

export type ScriptError = { phase: ScriptPhase; message: string };

type RunScriptBase = { script: string; env: ScriptEnvSnapshot };

export type RunScriptInput =
  | (RunScriptBase & { phase: "pre"; request: ScriptRequestContext })
  | (RunScriptBase & { phase: "post"; response: ScriptResponseContext });

export type RunScriptResult = {
  logs: string[];
  /** Last value per key, in first-write order. Kept even when the script throws. */
  envWrites: ScriptEnvWrite[];
  error?: ScriptError;
  /** Pre phase only: the request after the script's mutations. */
  request?: ScriptRequestContext;
};

function formatArg(arg: unknown): string {
  if (typeof arg === "string") return arg;
  if (arg === null) return "null";
  if (arg === undefined) return "undefined";
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function makeConsoleInterceptor(logs: string[]) {
  const capture =
    (level: string) =>
    (...args: unknown[]) => {
      const message = args.map(formatArg).join(" ");
      logs.push(level === "log" ? message : `[${level}] ${message}`);
    };
  return {
    log: capture("log"),
    warn: capture("warn"),
    error: capture("error"),
    info: capture("info"),
  };
}

/** Writes land in `overlay` (never the snapshot) so `get` after `set` sees them. */
function makeEnvAPI(snapshot: ScriptEnvSnapshot, overlay: Map<string, string>) {
  return {
    get: (key: string): string =>
      overlay.get(key) ?? (Object.hasOwn(snapshot, key) ? snapshot[key] : ""),
    set: (key: string, value: unknown) => {
      overlay.set(String(key), formatArg(value));
    },
  };
}

function findHeaderIndex(headers: KVPair[], key: string) {
  const wanted = key.toLowerCase();
  return headers.findIndex((h) => h.key.toLowerCase() === wanted);
}

function findHeader(headers: KVPair[], key: string): KVPair | undefined {
  return headers[findHeaderIndex(headers, key)];
}

function makeRequestHeadersAPI(headers: KVPair[]) {
  return {
    // A disabled row may share the key with an enabled one; read the enabled one.
    get: (key: string) =>
      findHeader(
        headers.filter((h) => h.enabled),
        key,
      )?.value,
    set: (key: string, value: string) => {
      const existing = findHeader(headers, key);
      if (existing) {
        existing.value = value;
        existing.enabled = true;
      } else {
        headers.push({ id: generateId(), key, value, enabled: true });
      }
    },
    delete: (key: string) => {
      const idx = findHeaderIndex(headers, key);
      if (idx !== -1) headers.splice(idx, 1);
    },
  };
}

/** Works on copies so mutations never touch the caller's resolved request. */
function makeRequestAPI(ctx: ScriptRequestContext) {
  const draft: ScriptRequestContext = {
    method: ctx.method,
    url: ctx.url,
    headers: ctx.headers.map((h) => ({ ...h })),
    body: { ...ctx.body },
  };
  const api = {
    method: ctx.method,
    url: {
      get: () => draft.url,
      set: (newUrl: string) => {
        draft.url = newUrl;
      },
    },
    headers: makeRequestHeadersAPI(draft.headers),
    body: {
      get: () => draft.body.content,
      set: (content: string) => {
        draft.body.content = content;
      },
    },
  };
  return { api, draft };
}

function makeResponseAPI(ctx: ScriptResponseContext) {
  // Lowercase once so lookups are case-insensitive in both directions.
  const headers = new Map(
    Object.entries(ctx.headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    status: ctx.status,
    statusText: ctx.statusText,
    text: () => ctx.body,
    json: () => JSON.parse(ctx.body) as unknown,
    headers: { get: (key: string) => headers.get(key.toLowerCase()) },
  };
}

/** Rewrites `res is not defined` into a pointer at the `rq.*` equivalent. */
function toScriptError(err: unknown, phase: ScriptPhase): ScriptError {
  const message = err instanceof Error ? err.message : String(err);
  if (!(err instanceof ReferenceError)) return { phase, message };
  const name = undefinedNameFromMessage(message);
  const replacement = name ? scriptGlobalReplacement(name) : undefined;
  if (!name || !replacement) return { phase, message };
  return { phase, message: undefinedGlobalMessage(name, replacement) };
}

/** Wrapped so a script doing `throw undefined` still counts as a failure. */
type Thrown = { value: unknown };

function execute(
  script: string,
  rq: Record<string, unknown>,
  logs: string[],
): Thrown | undefined {
  try {
    // new Function is intentional: single-user client app, no multi-tenancy.
    // `requestly` is kept as an alias of `rq` for scripts written before the rename.
    // eslint-disable-next-line no-new-func
    const fn = new Function("rq", "requestly", "console", script);
    fn(rq, rq, makeConsoleInterceptor(logs));
  } catch (err) {
    return { value: err };
  }
  return undefined;
}

/**
 * The single script executor used by manual Send, Relay and the chain runner.
 * Pure: reads env from `input.env`, reports writes in `envWrites` and never
 * touches stores — callers decide how to apply them.
 */
export function runScript(input: RunScriptInput): RunScriptResult {
  const logs: string[] = [];
  const overlay = new Map<string, string>();
  const environment = makeEnvAPI(input.env, overlay);
  const request =
    input.phase === "pre" ? makeRequestAPI(input.request) : undefined;
  const rq =
    input.phase === "pre"
      ? { request: request?.api, environment }
      : { response: makeResponseAPI(input.response), environment };

  const thrown = input.script.trim()
    ? execute(input.script, rq, logs)
    : undefined;

  return {
    logs,
    envWrites: [...overlay].map(([key, value]) => ({ key, value })),
    error: thrown ? toScriptError(thrown.value, input.phase) : undefined,
    request: request?.draft,
  };
}
