import { describe, expect, it } from "vitest";
import { findMistakenGlobals } from "./scriptLinter";

function flagged(code: string) {
  return findMistakenGlobals(code).map((hint) => ({
    text: code.slice(hint.from, hint.to),
    message: hint.message,
    insert: hint.fix.insert,
  }));
}

describe("findMistakenGlobals", () => {
  it("returns nothing for empty or rq-only scripts", () => {
    expect(flagged("  ")).toEqual([]);
    expect(
      flagged('const d = rq.response.json(); rq.environment.set("A", d.a);'),
    ).toEqual([]);
  });

  it("flags bare res/response/pm/environment with the rq replacement", () => {
    expect(
      flagged(
        'res.json(); response.status; pm.environment.set("a", 1); environment.get("x");',
      ),
    ).toEqual([
      { text: "res", message: "Did you mean `rq.response`?", insert: "rq.response" },
      {
        text: "response",
        message: "Did you mean `rq.response`?",
        insert: "rq.response",
      },
      { text: "pm", message: "Did you mean `rq`?", insert: "rq" },
      {
        text: "environment",
        message: "Did you mean `rq.environment`?",
        insert: "rq.environment",
      },
    ]);
  });

  it("ignores property accesses like x.response and rq.environment", () => {
    expect(flagged("const x = {}; x.response; x.pm; rq.environment;")).toEqual(
      [],
    );
  });

  it("ignores names the script declares itself", () => {
    expect(flagged("const res = rq.response; res.json();")).toEqual([]);
    expect(flagged("const { response } = rq; response.json();")).toEqual([]);
    expect(flagged("const { environment: env } = rq; env.get('a');")).toEqual(
      [],
    );
    expect(flagged("function f(response) { return response; } f(1);")).toEqual(
      [],
    );
  });

  it("ignores strings and comments", () => {
    expect(flagged("// res.json()\nconsole.log('pm', \"response\");")).toEqual(
      [],
    );
  });

  it("reports exact ranges for the quick fix", () => {
    const code = "const a = 1;\nres.json();";
    const [hint] = findMistakenGlobals(code);
    expect(hint.from).toBe(code.indexOf("res"));
    expect(hint.to).toBe(code.indexOf("res") + "res".length);
  });
});
