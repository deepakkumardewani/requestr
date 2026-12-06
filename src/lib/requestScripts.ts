import { resolveUrlTemplate } from "@/lib/queryString";
import type {
  ActiveEnvScriptInput,
  ActiveEnvScriptResult,
} from "@/lib/scriptEnv";
import type { ScriptRequestContext } from "@/lib/scriptRunner";
import type { ResponseData } from "@/types";

/**
 * Shared pre/post script steps for every send path (manual Send, Relay
 * `send_request`, chain request nodes). The runner is injected so the chain
 * runner stays free of store imports; production passes `runScriptOnActiveEnv`.
 */
export type RequestScriptRunner = (
  input: ActiveEnvScriptInput,
) => ActiveEnvScriptResult;

/** Template fields a pre-request script can rewrite. */
export type PreScriptFields = Pick<
  ScriptRequestContext,
  "url" | "headers" | "body"
>;

export type PreScriptStep = {
  /** Fields to hand to the shared resolver: the script's draft, or the untouched template. */
  fields: PreScriptFields;
  /** Null when the request has no pre-request script. */
  result: ActiveEnvScriptResult | null;
};

/** What one script phase did, shaped for a tool result or a run log. */
export type ScriptPhaseReport = {
  logs: string[];
  /** Keys written to the active environment; values are never reported. */
  envKeysWritten: string[];
  error?: string;
};

const hasScript = (script: string | undefined): script is string =>
  (script ?? "").trim().length > 0;

function resolveFields(
  fields: PreScriptFields,
  resolve: (text: string) => string,
): PreScriptFields {
  return {
    // Query values are encoded once here so the script sees a valid URL and a
    // resolved `&`/`=` can't split into extra segments before the final send.
    url: resolveUrlTemplate(fields.url, resolve),
    headers: fields.headers.map((header) => ({
      ...header,
      key: resolve(header.key),
      value: resolve(header.value),
    })),
    body: { ...fields.body, content: resolve(fields.body.content) },
  };
}

/**
 * Runs a pre-request script on a `{{VAR}}`-resolved draft (the script sees real
 * values). The caller must resolve the returned fields again with the shared
 * resolver, because the script may have just set a variable.
 */
export function runPreRequestScript(options: {
  script: string | undefined;
  request: PreScriptFields & Pick<ScriptRequestContext, "method">;
  resolve: (text: string) => string;
  run: RequestScriptRunner;
}): PreScriptStep {
  const { script, request, resolve, run } = options;
  const template = {
    url: request.url,
    headers: request.headers,
    body: request.body,
  };
  if (!hasScript(script)) return { fields: template, result: null };
  const draft = resolveFields(template, resolve);
  const result = run({
    phase: "pre",
    script,
    request: { ...draft, method: request.method },
  });
  const mutated = result.request ?? { ...draft, method: request.method };
  return {
    fields: { url: mutated.url, headers: mutated.headers, body: mutated.body },
    result,
  };
}

/** Runs a post-response script whatever the status; null when there is none. */
export function runPostResponseScript(options: {
  script: string | undefined;
  response: ResponseData;
  run: RequestScriptRunner;
}): ActiveEnvScriptResult | null {
  const { script, response, run } = options;
  if (!hasScript(script)) return null;
  return run({
    phase: "post",
    script,
    response: {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      body: response.body,
    },
  });
}

/** Script output for the Console tab, ending with the error (same `[error]` prefix as console.error). */
export function scriptConsoleLines(result: ActiveEnvScriptResult): string[] {
  if (!result.error) return result.logs;
  return [...result.logs, `[error] ${result.error.message}`];
}

/** Logs, written keys (only when they reached an environment) and the error message. */
export function toScriptPhaseReport(
  result: ActiveEnvScriptResult,
): ScriptPhaseReport {
  return {
    logs: result.logs,
    envKeysWritten: result.envWritesDropped
      ? []
      : result.envWrites.map((write) => write.key),
    ...(result.error ? { error: result.error.message } : {}),
  };
}
