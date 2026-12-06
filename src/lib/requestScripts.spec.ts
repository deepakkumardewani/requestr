import { describe, expect, it, vi } from "vitest";
import {
  runPostResponseScript,
  runPreRequestScript,
  scriptConsoleLines,
  toScriptPhaseReport,
} from "@/lib/requestScripts";
import { resolveHttpRequestTemplate } from "@/lib/resolveRequest";
import type { ActiveEnvScriptInput, ActiveEnvScriptResult } from "@/lib/scriptEnv";
import { runScript } from "@/lib/scriptRunner";
import type { ResponseData } from "@/types";

const template = {
  method: "GET" as const,
  url: "{{BASE}}/items",
  headers: [{ id: "h1", key: "X-Id", value: "{{ID}}", enabled: true }],
  body: { type: "none" as const, content: "" },
};

const vars: Record<string, string> = { BASE: "https://api.test", ID: "7" };
const resolve = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? "");

/** The real pure executor with an empty env, so the injected runner shape is exercised end to end. */
const run = vi.fn(
  (input: ActiveEnvScriptInput): ActiveEnvScriptResult => ({
    ...runScript({ ...input, env: {} }),
    envWritesDropped: false,
  }),
);

const response: ResponseData = {
  status: 404,
  statusText: "Not Found",
  headers: { "content-type": "application/json" },
  body: '{"token":"abc"}',
  duration: 1,
  size: 15,
  url: "https://api.test/items",
  method: "GET",
  timestamp: 1,
};

function result(over: Partial<ActiveEnvScriptResult> = {}): ActiveEnvScriptResult {
  return { logs: ["hi"], envWrites: [{ key: "TOKEN", value: "secret" }], envWritesDropped: false, ...over };
}

describe("runPreRequestScript", () => {
  it("[success] returns the untouched template and no result when there is no script", () => {
    run.mockClear();
    const step = runPreRequestScript({ script: "  ", request: template, resolve, run });
    expect(step).toEqual({ fields: { url: template.url, headers: template.headers, body: template.body }, result: null });
    expect(run).not.toHaveBeenCalled();
  });

  it("[success] runs on the resolved draft and returns the script's mutations", () => {
    const step = runPreRequestScript({
      script: 'rq.request.url.set(rq.request.url.get() + "?x=1"); rq.request.headers.set("X-New", "{{ID}}");',
      request: template,
      resolve,
      run,
    });
    expect(step.fields.url).toBe("https://api.test/items?x=1");
    expect(step.fields.headers.find((h) => h.key === "X-Id")?.value).toBe("7");
    // Left for the shared resolver, which runs after the script.
    expect(step.fields.headers.find((h) => h.key === "X-New")?.value).toBe("{{ID}}");
    expect(step.result?.error).toBeUndefined();
  });

  it("[invalid] a throwing script keeps the resolved draft and reports the error", () => {
    const step = runPreRequestScript({ script: 'throw new Error("boom")', request: template, resolve, run });
    expect(step.fields.url).toBe("https://api.test/items");
    expect(step.result?.error?.message).toContain("boom");
  });
});

describe("runPostResponseScript", () => {
  it("[success] runs whatever the status and sees the response", () => {
    const out = runPostResponseScript({
      script: 'rq.environment.set("T", rq.response.json().token); console.log(rq.response.status);',
      response,
      run,
    });
    expect(out?.envWrites).toEqual([{ key: "T", value: "abc" }]);
    expect(out?.logs.join("\n")).toContain("404");
  });

  it("[success] is null when there is no script", () => {
    expect(runPostResponseScript({ script: "", response, run })).toBeNull();
  });
});

describe("toScriptPhaseReport", () => {
  it("[success] reports written keys and never their values", () => {
    const report = toScriptPhaseReport(result());
    expect(report).toEqual({ logs: ["hi"], envKeysWritten: ["TOKEN"] });
    expect(JSON.stringify(report)).not.toContain("secret");
  });

  it("[invalid] reports no keys when the writes were dropped, and carries the error", () => {
    const report = toScriptPhaseReport(
      result({ envWritesDropped: true, error: { phase: "post", message: "bad" } }),
    );
    expect(report).toEqual({ logs: ["hi"], envKeysWritten: [], error: "bad" });
  });
});

describe("scriptConsoleLines", () => {
  it("[success] appends the error after the logs", () => {
    expect(scriptConsoleLines(result({ error: { phase: "pre", message: "bad" } }))).toEqual(["hi", "[error] bad"]);
    expect(scriptConsoleLines(result())).toEqual(["hi"]);
  });
});

describe("pre-script send path", () => {
  it("[success] encodes a resolved param value exactly once on the wire", () => {
    const env: Record<string, string> = { BASE_URL: "https://x.test", USERNAME: "a b&c={d}" };
    const resolveEnv = (text: string) =>
      text.replace(/\{\{(\w+)\}\}/g, (match, key: string) => env[key] ?? match);
    const params = [{ id: "p1", key: "test", value: "{{USERNAME}}", enabled: true, type: "query" as const }];
    let seenUrl = "";
    const pre = runPreRequestScript({
      script: 'rq.request.headers.set("X-Seen", rq.request.url.get());',
      request: { ...template, url: "{{BASE_URL}}/a?test={{USERNAME}}" },
      resolve: resolveEnv,
      run: (input) => {
        if (input.phase === "pre") seenUrl = input.request.url;
        return run(input);
      },
    });
    const { resolvedRequest } = resolveHttpRequestTemplate(
      { ...pre.fields, params, globalHeaders: [], globalBaseUrl: "" },
      resolveEnv,
    );

    expect(seenUrl).toBe("https://x.test/a?test=a%20b%26c%3D%7Bd%7D");
    expect(() => new URL(seenUrl)).not.toThrow();
    expect(resolvedRequest.url).toBe("https://x.test/a?test=a%20b%26c%3D%7Bd%7D");
  });
});
