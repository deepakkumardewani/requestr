import vm from "node:vm";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it } from "vitest";
import { EVAL_WORKER_URL } from "@/lib/chainEvalHost";
import {
  assertNotBlobWorker,
  BLOCKED_GLOBALS,
  FONT_LOADING_GLOBALS,
  lockdownCodeGeneration,
  lockdownGlobals,
  RELAY_WORKER_NAME,
} from "@/lib/chainEvalLockdown";

function makeScope() {
  const proto: Record<string, unknown> = {
    indexedDB: {},
    importScripts: () => {},
  };
  const scope = Object.create(proto) as Record<string, unknown>;
  for (const name of BLOCKED_GLOBALS) {
    if (!(name in proto)) scope[name] = () => "reachable";
  }
  scope.navigator = { sendBeacon: () => true };
  scope.postMessage = () => "kept";
  scope.onmessage = null;
  return { scope, proto };
}

describe("lockdownGlobals font loading", () => {
  it.each(FONT_LOADING_GLOBALS)("makes %s undefined on the global", (name) => {
    const scope: Record<string, unknown> = { [name]: () => "reachable" };
    lockdownGlobals(scope);
    expect(typeof scope[name]).toBe("undefined");
  });

  it("covers FontFace and fonts", () => {
    expect([...FONT_LOADING_GLOBALS]).toEqual(["FontFace", "fonts"]);
  });
});

describe("lockdownGlobals", () => {
  it.each(BLOCKED_GLOBALS)("makes %s undefined on the global", (name) => {
    const { scope } = makeScope();
    lockdownGlobals(scope);
    expect(typeof scope[name]).toBe("undefined");
  });

  it("neutralises members defined on the prototype chain", () => {
    const { scope, proto } = makeScope();
    lockdownGlobals(scope);
    expect(proto.indexedDB).toBeUndefined();
    expect(Object.getPrototypeOf(scope).importScripts).toBeUndefined();
  });

  it("neutralises navigator.sendBeacon", () => {
    const { scope } = makeScope();
    lockdownGlobals(scope);
    expect((scope.navigator as { sendBeacon?: unknown }).sendBeacon).toBeUndefined();
  });

  it("cannot be undone by reassignment", () => {
    const { scope } = makeScope();
    lockdownGlobals(scope);
    expect(() => {
      "use strict";
      scope.fetch = () => "restored";
    }).toThrow();
    expect(scope.fetch).toBeUndefined();
  });

  it("keeps postMessage and onmessage for the worker harness", () => {
    const { scope } = makeScope();
    lockdownGlobals(scope);
    expect((scope.postMessage as () => string)()).toBe("kept");
    scope.onmessage = () => {};
    expect(scope.onmessage).toBeTypeOf("function");
  });

  it("neutralises navigator.serviceWorker", () => {
    const { scope } = makeScope();
    (scope.navigator as Record<string, unknown>).serviceWorker = {};
    lockdownGlobals(scope);
    expect((scope.navigator as { serviceWorker?: unknown }).serviceWorker).toBeUndefined();
  });

  it("works when the scope has no navigator", () => {
    expect(() => lockdownGlobals({})).not.toThrow();
  });
});

/**
 * Runs the lockdown in a throwaway realm so the test runner's own `Function` and
 * prototypes stay intact; the function is self-contained for exactly this.
 */
function inLockedRealm(probe: string, globals: object = {}): unknown {
  const context = vm.createContext({ ...globals });
  vm.runInContext(`(${lockdownCodeGeneration.toString()})(globalThis);`, context);
  return vm.runInContext(probe, context);
}

describe("lockdownCodeGeneration", () => {
  it.each([
    ["Function constructor", "Function('return 1')()"],
    ["arrow constructor", "(() => {}).constructor('return 1')()"],
    ["async constructor", "(async () => {}).constructor('return 1')"],
    ["generator constructor", "(function* () {}).constructor('yield 1')"],
    ["async generator constructor", "(async function* () {}).constructor('yield 1')"],
    ["import via constructor", "(() => {}).constructor(\"return import('https://x')\")()"],
  ])("blocks %s", (_label, probe) => {
    expect(() => inLockedRealm(probe)).toThrow(/code generation is disabled/);
  });

  it("removes eval", () => {
    expect(inLockedRealm("typeof eval")).toBe("undefined");
  });

  it("cannot be undone by redefining the constructor", () => {
    expect(() =>
      inLockedRealm("Object.defineProperty(Object.getPrototypeOf(() => {}), 'constructor', { value: 1 })"),
    ).toThrow();
  });

  it("leaves ordinary code running", () => {
    expect(inLockedRealm("[1, 2, 3].map((n) => n * 2).join(',')")).toBe("2,4,6");
  });

  // Under the worker CSP's 'unsafe-eval' a string timer would compile code at runtime.
  it.each(["setTimeout", "setInterval"])("refuses a string callback to %s", (timer) => {
    const timers = { [timer]: (handler: unknown) => typeof handler };
    expect(() => inLockedRealm(`${timer}("import('https://x')", 0)`, timers)).toThrow(
      /code generation is disabled/,
    );
  });

  it.each(["setTimeout", "setInterval"])("still schedules a function callback with %s", (timer) => {
    const timers = { [timer]: (handler: unknown, ms: unknown) => `${typeof handler}:${ms}` };
    expect(inLockedRealm(`${timer}(() => {}, 5)`, timers)).toBe("function:5");
  });
});

describe("lockdownGlobals for the relay worker", () => {
  it("applies code-generation blocking only when the worker carries the relay name", () => {
    const plain = { name: "" };
    lockdownGlobals(plain);
    expect(Object.hasOwn(plain, "Function")).toBe(false);
    expect(RELAY_WORKER_NAME).toBeTruthy();
  });
});

describe("blob: worker guard", () => {
  it("refuses to lock down (and so to start) a worker loaded from a blob: URL", () => {
    const scope = { location: { protocol: "blob:" } };
    expect(() => assertNotBlobWorker(scope)).toThrow(/blob:/);
    expect(() => lockdownGlobals(scope)).toThrow(/blob:/);
  });

  it.each(["https:", "http:"])("accepts a worker loaded from an %s URL", (protocol) => {
    expect(() => lockdownGlobals({ location: { protocol } })).not.toThrow();
  });
});

describe("network backstops", () => {
  it.each(["WebSocketStream", "Notification"])("neutralises %s even when absent", (name) => {
    const scope: Record<string, unknown> = {};
    lockdownGlobals(scope);
    expect(Object.hasOwn(scope, name)).toBe(true);
    expect(scope[name]).toBeUndefined();
  });

  it("neutralises navigator.storage (OPFS)", () => {
    const scope = { navigator: { storage: { getDirectory: () => "opfs" } } };
    lockdownGlobals(scope);
    expect((scope.navigator as { storage?: unknown }).storage).toBeUndefined();
  });
});

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

/** The CSP Next actually serves on `pathname`, resolved the way Next matches `source`. */
async function servedCsp(pathname: string): Promise<string[]> {
  const { default: nextConfig } = await import("../../next.config");
  const rules = ((await nextConfig.headers?.()) ?? []) as HeaderRule[];
  return rules
    .filter((rule) => getPathMatch(rule.source)(pathname) !== false)
    .flatMap((rule) => rule.headers)
    .filter((header) => header.key === "Content-Security-Policy")
    .map((header) => header.value);
}

function directive(csp: string, name: string): string | undefined {
  return csp
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `));
}

describe("worker CSP served on the worker URL", () => {
  it("is served on the URL the host actually spawns", async () => {
    const [csp, ...rest] = await servedCsp(EVAL_WORKER_URL);
    expect(rest).toHaveLength(0);
    expect(directive(csp, "default-src")).toBe("default-src 'none'");
    expect(directive(csp, "connect-src")).toBe("connect-src 'none'");
    // No remote origin, scheme or wildcard: a remote import() is refused.
    expect(directive(csp, "script-src")).toBe("script-src 'self' 'unsafe-eval'");
  });

  it("is not served on app pages, which load from many user-chosen origins", async () => {
    expect(await servedCsp("/")).toHaveLength(0);
  });
});
