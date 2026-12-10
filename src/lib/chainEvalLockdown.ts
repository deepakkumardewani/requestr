/**
 * Removes network, storage and script-loading APIs from the Evaluate worker's global
 * scope. The worker is same-origin, so without this user JS could read the app's
 * IndexedDB (env vars/secrets) and exfiltrate it. `postMessage`/`onmessage` are
 * deliberately left intact: the worker harness needs them.
 */

/** Global identifiers Evaluate code must not reach. Shared with the compile-time shadowing. */
export const BLOCKED_GLOBALS = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "WebTransport",
  "EventSource",
  "indexedDB",
  "caches",
  "importScripts",
  "BroadcastChannel",
  "localStorage",
  "sessionStorage",
  // Spawning a worker (e.g. from a Blob URL) would yield a fresh, unlocked global.
  "Worker",
  "SharedWorker",
  // Chromium's streaming WebSocket; otherwise gated only by connect-src.
  "WebSocketStream",
  // A notification's icon URL is fetched when the origin has notification permission.
  "Notification",
] as const;

/**
 * Font loading fetches a URL, which would exfiltrate data. Neutralised on the global
 * only: not shadowed as parameters, so user code can still declare a `fonts` variable.
 */
export const FONT_LOADING_GLOBALS = ["FontFace", "fonts"] as const;

/** Members of `navigator` that can send data off-device, spawn a fresh global, or
 *  reach origin storage (OPFS via `storage.getDirectory()`). */
const BLOCKED_NAVIGATOR_MEMBERS = [
  "sendBeacon",
  "serviceWorker",
  "storage",
] as const;

/**
 * A `blob:` worker inherits the creating document's CSP (the app sends none), so the
 * worker CSP served with the script would never apply. Bundlers spawn workers this way,
 * which is why the host loads the worker from a plain same-origin URL.
 */
const BLOB_PROTOCOL = "blob:";

/** Worker name that selects the extra code-generation lockdown (Relay's `query_data`). */
export const RELAY_WORKER_NAME = "relay-query";

function neutralise(target: object, name: string): void {
  // Walk the prototype chain: browsers may define these on WorkerGlobalScope.prototype
  // rather than on the global itself, so `self.fetch = undefined` alone is bypassable
  // via `Object.getPrototypeOf(self).fetch`.
  for (
    let obj: object | null = target;
    obj && obj !== Object.prototype;
    obj = Object.getPrototypeOf(obj)
  ) {
    if (!Object.hasOwn(obj, name)) continue;
    Object.defineProperty(obj, name, {
      value: undefined,
      writable: false,
      configurable: false,
    });
  }
  // Also cover the case where nothing defines it, so it cannot be re-added later.
  if (!Object.hasOwn(target, name)) {
    Object.defineProperty(target, name, {
      value: undefined,
      writable: false,
      configurable: false,
    });
  }
}

type LockdownScope = {
  navigator?: object;
  name?: string;
  location?: { protocol?: string };
};

/** Fails closed: a worker that would run without its CSP refuses to start. */
export function assertNotBlobWorker(scope: object = globalThis): void {
  if ((scope as LockdownScope).location?.protocol !== BLOB_PROTOCOL) return;
  throw new Error(
    "the evaluate sandbox must load from its same-origin URL, not a blob: URL",
  );
}

/**
 * Blocks `Function`, `eval` and the Async/Generator constructors, so user code cannot
 * compile more code through them or reach a fresh `import()` via
 * `(() => {}).constructor(...)`. String timer callbacks are refused too: under the
 * worker CSP's `'unsafe-eval'` they would compile code at runtime past every static
 * check. Self-contained on purpose: tests run its source inside a separate realm, so
 * the test runner's own `Function` stays intact.
 * Must run after anything that needs `Function` has captured it.
 */
export function lockdownCodeGeneration(scope: object = globalThis): void {
  const blocked = function blockedConstructor() {
    throw new Error("code generation is disabled in this sandbox");
  };
  for (const timer of ["setTimeout", "setInterval"]) {
    const original: unknown = Reflect.get(scope, timer);
    if (typeof original !== "function") continue;
    Object.defineProperty(scope, timer, {
      value: (handler: unknown, ...rest: unknown[]) => {
        if (typeof handler !== "function") blocked();
        return Reflect.apply(original, scope, [handler, ...rest]);
      },
      writable: false,
      configurable: false,
    });
  }
  const prototypes = [
    Function.prototype,
    Object.getPrototypeOf(async () => {}),
    Object.getPrototypeOf(function* () {}),
    Object.getPrototypeOf(async function* () {}),
  ];
  for (const proto of prototypes) {
    Object.defineProperty(proto, "constructor", {
      value: blocked,
      writable: false,
      configurable: false,
    });
  }
  for (const name of ["Function", "eval"]) {
    Object.defineProperty(scope, name, {
      value: name === "eval" ? undefined : blocked,
      writable: false,
      configurable: false,
    });
  }
}

/** Applies the lockdown to `scope` (the worker global; injectable for tests). */
export function lockdownGlobals(scope: object = globalThis): void {
  assertNotBlobWorker(scope);
  for (const name of [...BLOCKED_GLOBALS, ...FONT_LOADING_GLOBALS]) {
    neutralise(scope, name);
  }
  if ((scope as LockdownScope).name === RELAY_WORKER_NAME) {
    lockdownCodeGeneration(scope);
  }
  const { navigator } = scope as LockdownScope;
  if (!navigator) return;
  for (const member of BLOCKED_NAVIGATOR_MEMBERS) neutralise(navigator, member);
}
