import { describe, expect, it, vi } from "vitest";
import {
  runScript,
  type ScriptRequestContext,
  type ScriptResponseContext,
} from "./scriptRunner";

vi.mock("@/lib/utils", () => ({
  generateId: vi.fn(() => "id-mock"),
}));

const baseRequest: ScriptRequestContext = {
  url: "https://a.test",
  method: "GET",
  headers: [{ id: "h1", key: "X-Old", value: "1", enabled: true }],
  body: { type: "json", content: "{}" },
};

const jsonResponse: ScriptResponseContext = {
  status: 200,
  statusText: "OK",
  headers: { "Content-Type": "application/json", "x-trace": "t-1" },
  body: '{"accessToken":"tok-123","x":true,"n":7}',
};

function pre(script: string, env: Record<string, string> = {}) {
  return runScript({ phase: "pre", script, request: baseRequest, env });
}

function post(script: string, env: Record<string, string> = {}) {
  return runScript({ phase: "post", script, response: jsonResponse, env });
}

describe("runScript — bindings", () => {
  it("runs the documented post script with rq and captures the env write", () => {
    const out = post(
      'const d = rq.response.json(); console.log(rq.response.status, d); rq.environment.set("ACCESS_TOKEN", d.accessToken)',
    );
    expect(out.error).toBeUndefined();
    expect(out.logs).toEqual([`200 ${jsonResponse.body}`]);
    expect(out.envWrites).toEqual([{ key: "ACCESS_TOKEN", value: "tok-123" }]);
  });

  it("keeps requestly as an alias of the same rq object", () => {
    const out = post(
      'console.log(rq === requestly); requestly.environment.set("A", "1")',
    );
    expect(out.logs).toEqual(["true"]);
    expect(out.envWrites).toEqual([{ key: "A", value: "1" }]);
  });

  it("returns no error, no writes and an unchanged request for an empty script", () => {
    const out = pre("   ");
    expect(out).toEqual({
      logs: [],
      envWrites: [],
      error: undefined,
      request: baseRequest,
    });
  });
});

describe("runScript — pre phase", () => {
  it("captures console output and request mutations without touching the input", () => {
    const out = pre(`
      console.log("hi", { a: 1 }, rq.request.method);
      console.warn("w");
      rq.request.url.set("https://b.test");
      rq.request.headers.set("x-old", "2");
      rq.request.headers.set("X-New", "3");
      rq.request.body.set('{"b":1}');
    `);
    expect(out.error).toBeUndefined();
    expect(out.logs).toEqual(['hi {"a":1} GET', "[warn] w"]);
    expect(out.request?.url).toBe("https://b.test");
    expect(out.request?.headers.map((h) => [h.key, h.value])).toEqual([
      ["X-Old", "2"],
      ["X-New", "3"],
    ]);
    expect(out.request?.body.content).toBe('{"b":1}');
    expect(baseRequest.headers[0].value).toBe("1");
    expect(baseRequest.url).toBe("https://a.test");
  });

  it("reads and deletes request headers case-insensitively", () => {
    const out = pre(
      'console.log(rq.request.headers.get("x-OLD")); rq.request.headers.delete("x-old");',
    );
    expect(out.logs).toEqual(["1"]);
    expect(out.request?.headers).toEqual([]);
  });

  it("headers.get skips a disabled row sharing the key", () => {
    const out = runScript({
      phase: "pre",
      script: 'console.log(rq.request.headers.get("authorization"));',
      env: {},
      request: {
        ...baseRequest,
        headers: [
          { id: "a", key: "Authorization", value: "old", enabled: false },
          { id: "b", key: "Authorization", value: "new", enabled: true },
        ],
      },
    });
    expect(out.logs).toEqual(["new"]);
  });

  it("does not expose rq.response before the request is sent", () => {
    expect(pre("console.log(typeof rq.response)").logs).toEqual(["undefined"]);
  });
});

describe("runScript — post phase", () => {
  it("exposes text() and json()", () => {
    const out = post(
      "console.log(rq.response.text()); console.log(rq.response.json().n + 1);",
    );
    expect(out.logs).toEqual([jsonResponse.body, "8"]);
  });

  it("reads headers case-insensitively in both directions", () => {
    const out = post(`
      console.log(rq.response.headers.get("content-type"));
      console.log(rq.response.headers.get("X-TRACE"));
      console.log(rq.response.headers.get("missing"));
    `);
    expect(out.logs).toEqual(["application/json", "t-1", "undefined"]);
  });

  it("returns a phase-tagged error when the script throws", () => {
    const out = post("rq.response.json(");
    expect(out.error?.phase).toBe("post");
    expect(out.error?.message).toBeTruthy();
  });

  it("treats `throw undefined` as a failure", () => {
    expect(post("throw undefined;").error).toEqual({
      phase: "post",
      message: "undefined",
    });
  });
});

describe("runScript — environment", () => {
  it("reads the snapshot and returns '' for unknown keys", () => {
    const out = pre(
      'console.log(rq.environment.get("HOST")); console.log(rq.environment.get("NOPE") === "");',
      { HOST: "api.test" },
    );
    expect(out.logs).toEqual(["api.test", "true"]);
  });

  it("sees its own writes, keeps the last value per key and leaves the snapshot alone", () => {
    const env = { TOKEN: "old" };
    const out = pre(
      `rq.environment.set("TOKEN", "a");
       rq.environment.set("COUNT", 3);
       rq.environment.set("TOKEN", "b");
       console.log(rq.environment.get("TOKEN"));`,
      env,
    );
    expect(out.logs).toEqual(["b"]);
    expect(out.envWrites).toEqual([
      { key: "TOKEN", value: "b" },
      { key: "COUNT", value: "3" },
    ]);
    expect(env.TOKEN).toBe("old");
  });

  it("keeps writes made before the script threw", () => {
    const out = post('rq.environment.set("A", "1"); throw new Error("boom");');
    expect(out.envWrites).toEqual([{ key: "A", value: "1" }]);
    expect(out.error).toEqual({ phase: "post", message: "boom" });
  });
});

describe("runScript — mistaken globals (A3)", () => {
  it.each([
    ["res.json()", "`res` is not defined — use `rq.response`"],
    ["response.status", "`response` is not defined — use `rq.response`"],
    ['pm.environment.set("a", 1)', "`pm` is not defined — use `rq`"],
    ['environment.get("a")', "`environment` is not defined — use `rq.environment`"],
  ])("%s reports a pointer at the rq equivalent", (script, message) => {
    expect(post(script).error).toEqual({ phase: "post", message });
  });

  it("maps JavaScriptCore's wording too", () => {
    const out = pre("throw new ReferenceError(\"Can't find variable: pm\")");
    expect(out.error?.message).toBe("`pm` is not defined — use `rq`");
  });

  it("leaves other ReferenceErrors untouched", () => {
    expect(pre("foo.bar()").error?.message).toBe("foo is not defined");
  });
});
