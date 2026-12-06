import type { LookupAddress } from "node:dns";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guardedFetchText, type RequestFn } from "./guardedFetch";
import type { ResolveAll } from "./ssrfGuard";

/**
 * A real local server stands in for the internet. DNS is stubbed so test
 * hostnames look public, and the request function dials the local server
 * instead of the (fake) resolved address.
 */
const PUBLIC_IP = "93.184.216.34";
const SPEC = JSON.stringify({ openapi: "3.0.0", info: { title: "Demo" } });
const CHUNK = "x".repeat(512);

const hostTable: Record<string, string> = {
  "api.test": PUBLIC_IP,
  "mirror.test": PUBLIC_IP,
  "internal.test": "10.0.0.5",
};

const stubResolve: ResolveAll = async (hostname) => {
  const address = hostTable[hostname];
  if (!address) {
    throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), {
      code: "ENOTFOUND",
    });
  }
  return [{ address, family: 4 } satisfies LookupAddress];
};

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

const redirect =
  (location: string): Handler =>
  (_req, res) => {
    res.writeHead(302, { location });
    res.end();
  };

const routes: Record<string, Handler> = {
  "api.test/openapi.json": (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(SPEC);
  },
  "api.test/missing": (_req, res) => {
    res.writeHead(404, "Not Found");
    res.end("nope");
  },
  "api.test/to-mirror": redirect("http://mirror.test/spec.json"),
  "mirror.test/spec.json": (_req, res) => {
    res.writeHead(200);
    res.end(SPEC);
  },
  "api.test/to-metadata": redirect("http://169.254.169.254/latest/meta-data"),
  "api.test/to-internal": redirect("http://internal.test/admin"),
  "api.test/to-file": redirect("file:///etc/passwd"),
  "api.test/loop": redirect("/loop"),
  "api.test/huge": (_req, res) => {
    // Chunked with no Content-Length: the cap must come from counted bytes.
    res.writeHead(200);
    const timer = setInterval(() => res.write(CHUNK), 1);
    res.on("close", () => clearInterval(timer));
  },
  "api.test/hang": () => {
    // Never answers, so only the deadline can end the request.
  },
};

let endlessErrorClosed: Promise<void> = Promise.resolve();

routes["api.test/endless-404"] = (_req, res) => {
  res.writeHead(404);
  const timer = setInterval(() => res.write(CHUNK), 1);
  endlessErrorClosed = new Promise((resolve) =>
    res.on("close", () => {
      clearInterval(timer);
      resolve();
    }),
  );
};

let server: Server;
let port = 0;

const viaLocalServer: RequestFn = (url, options) =>
  httpRequest({
    host: "127.0.0.1",
    port,
    path: `${url.pathname}${url.search}`,
    method: options.method,
    headers: { ...options.headers, host: url.host },
    signal: options.signal,
  });

const deps = { resolve: stubResolve, request: viaLocalServer };

beforeAll(async () => {
  server = createServer((req, res) => {
    const key = `${req.headers.host}${req.url}`;
    const handler = routes[key];
    if (!handler) {
      res.writeHead(500);
      res.end(`unexpected ${key}`);
      return;
    }
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe("guardedFetchText", () => {
  it("returns the body and final URL of a public spec", async () => {
    const result = await guardedFetchText(
      "http://api.test/openapi.json",
      {},
      deps,
    );
    expect(result).toEqual({
      ok: true,
      text: SPEC,
      finalUrl: "http://api.test/openapi.json",
    });
  });

  it("maps an upstream 404 to UPSTREAM_HTTP with the status", async () => {
    const result = await guardedFetchText("http://api.test/missing", {}, deps);
    expect(result).toMatchObject({
      ok: false,
      code: "UPSTREAM_HTTP",
      upstreamStatus: 404,
    });
  });

  it("drops the connection of an error response that never ends", async () => {
    const result = await guardedFetchText(
      "http://api.test/endless-404",
      { timeoutMs: 5_000 },
      deps,
    );
    expect(result).toMatchObject({ ok: false, code: "UPSTREAM_HTTP" });
    await endlessErrorClosed;
  });

  it("follows a redirect to another public host", async () => {
    const result = await guardedFetchText(
      "http://api.test/to-mirror",
      {},
      deps,
    );
    expect(result).toMatchObject({
      ok: true,
      finalUrl: "http://mirror.test/spec.json",
    });
  });

  it.each([
    ["an IP literal in the metadata range", "/to-metadata", "BLOCKED_HOST"],
    ["a hostname resolving to a private IP", "/to-internal", "BLOCKED_HOST"],
    ["a non-http scheme", "/to-file", "INVALID_URL"],
  ])("blocks a redirect to %s", async (_label, path, code) => {
    const result = await guardedFetchText(`http://api.test${path}`, {}, deps);
    expect(result).toMatchObject({ ok: false, code });
  });

  it("stops after the maximum number of redirects", async () => {
    const result = await guardedFetchText(
      "http://api.test/loop",
      { maxRedirects: 2 },
      deps,
    );
    expect(result).toMatchObject({ ok: false, code: "TOO_MANY_REDIRECTS" });
  });

  it("aborts a streamed body once it passes the size cap", async () => {
    const result = await guardedFetchText(
      "http://api.test/huge",
      { maxBytes: 4 * CHUNK.length },
      deps,
    );
    expect(result).toMatchObject({ ok: false, code: "TOO_LARGE" });
  });

  it("times out a server that never answers", async () => {
    const result = await guardedFetchText(
      "http://api.test/hang",
      { timeoutMs: 150 },
      deps,
    );
    expect(result).toMatchObject({ ok: false, code: "TIMEOUT" });
  });

  it("times out a DNS lookup that never settles", async () => {
    const result = await guardedFetchText(
      "http://api.test/openapi.json",
      { timeoutMs: 100 },
      { ...deps, resolve: () => new Promise(() => {}) },
    );
    expect(result).toMatchObject({ ok: false, code: "TIMEOUT" });
  });

  it("rejects a host that resolves to a private address before connecting", async () => {
    const result = await guardedFetchText("http://internal.test/", {}, deps);
    expect(result).toMatchObject({ ok: false, code: "BLOCKED_HOST" });
  });

  it("rejects loopback and metadata literals without any request", async () => {
    for (const url of ["http://127.0.0.1:4659/", "http://169.254.169.254/"]) {
      const result = await guardedFetchText(url, {}, deps);
      expect(result).toMatchObject({ ok: false, code: "BLOCKED_HOST" });
    }
  });

  it("rejects URLs carrying credentials", async () => {
    const result = await guardedFetchText(
      "http://user:secret@api.test/openapi.json",
      {},
      deps,
    );
    expect(result).toMatchObject({ ok: false, code: "INVALID_URL" });
  });

  it("reports an unknown host as a network error", async () => {
    const result = await guardedFetchText("http://nowhere.test/", {}, deps);
    expect(result).toMatchObject({ ok: false, code: "NETWORK_ERROR" });
  });
});
