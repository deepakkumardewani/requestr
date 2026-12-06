import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PROXY_RESPONSE_BYTES } from "@/lib/constants";
import { ALLOW_PRIVATE_NETWORK_ENV } from "./proxyGuard";
import { POST } from "./route";

const { dnsLookup } = vi.hoisted(() => ({ dnsLookup: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: dnsLookup }));

const PUBLIC_IP = "93.184.216.34";

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/proxy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/proxy", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("returns 400 when body is not valid JSON", async () => {
    const req = new Request("http://localhost/api/proxy", {
      method: "POST",
      body: "not-json{",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const data = (await res.json()) as { code: string };
    expect(data.code).toBe("INVALID_PAYLOAD");
  });

  it("returns 400 when url is missing", async () => {
    const res = await POST(jsonRequest({ method: "GET" }));
    expect(res.status).toBe(400);
    const data = (await res.json()) as { code: string };
    expect(data.code).toBe("MISSING_URL");
  });

  it("returns 400 when url is invalid", async () => {
    const res = await POST(jsonRequest({ url: "not a url", method: "GET" }));
    expect(res.status).toBe(400);
    const data = (await res.json()) as { code: string };
    expect(data.code).toBe("INVALID_URL");
  });

  it("proxies a valid request and returns status, headers, body, and timing headers", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response("hello", {
        status: 201,
        statusText: "Created",
        headers: {
          "Content-Type": "text/plain",
          "X-Upstream": "1",
        },
      }),
    );

    const res = await POST(
      jsonRequest({
        url: "https://example.com/path",
        method: "get",
        headers: { Authorization: "Bearer x" },
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Timing-TTFB")).toBeTruthy();
    expect(res.headers.get("X-Timing-Download")).toBeTruthy();
    expect(res.headers.get("X-Timing-Total")).toBeTruthy();

    const data = (await res.json()) as {
      status: number;
      statusText: string;
      body: string;
      headers: Record<string, string>;
    };

    expect(data.status).toBe(201);
    expect(data.statusText).toBe("Created");
    expect(data.body).toBe("hello");
    expect(data.headers["content-type"]).toContain("text/plain");
    expect(data.headers["x-upstream"]).toBe("1");

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "https://example.com/path",
      expect.objectContaining({
        method: "GET",
        headers: { Authorization: "Bearer x" },
        redirect: "follow",
      }),
    );
  });

  it("sends redirect manual when followRedirects is false", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response(""));

    await POST(
      jsonRequest({
        url: "https://example.com/",
        method: "POST",
        followRedirects: false,
      }),
    );

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "https://example.com/",
      expect.objectContaining({
        redirect: "manual",
      }),
    );
  });

  it("returns 413 when Content-Length exceeds limit", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response("", {
        status: 200,
        headers: {
          "content-length": String(MAX_PROXY_RESPONSE_BYTES + 1),
        },
      }),
    );

    const res = await POST(
      jsonRequest({ url: "https://example.com/big", method: "GET" }),
    );

    expect(res.status).toBe(413);
    const data = (await res.json()) as { code: string };
    expect(data.code).toBe("RESPONSE_TOO_LARGE");
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("returns 413 when actual body exceeds limit after read", async () => {
    const huge = "z".repeat(MAX_PROXY_RESPONSE_BYTES + 1);
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(huge, {
        status: 200,
        headers: {},
      }),
    );

    const res = await POST(
      jsonRequest({ url: "https://example.com/stream", method: "GET" }),
    );

    expect(res.status).toBe(413);
    const data = (await res.json()) as { code: string };
    expect(data.code).toBe("RESPONSE_TOO_LARGE");
  });

  it("returns 502 when fetch throws", async () => {
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(
      new Error("ECONNREFUSED"),
    );

    const res = await POST(
      jsonRequest({ url: "https://example.com/offline", method: "GET" }),
    );

    expect(res.status).toBe(502);
    const data = (await res.json()) as { code: string; error: string };
    expect(data.code).toBe("UPSTREAM_ERROR");
    expect(data.error).toContain("ECONNREFUSED");
  });

  it("returns 502 when fetch throws a non-Error value", async () => {
    vi.mocked(globalThis.fetch).mockRejectedValueOnce("boom");

    const res = await POST(
      jsonRequest({ url: "https://example.com/", method: "GET" }),
    );

    expect(res.status).toBe(502);
    const data = (await res.json()) as { code: string };
    expect(data.code).toBe("UPSTREAM_ERROR");
  });
});

describe("POST /api/proxy private-network guard", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn();
    dnsLookup.mockReset();
    dnsLookup.mockResolvedValue([{ address: PUBLIC_IP, family: 4 }]);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv(ALLOW_PRIVATE_NETWORK_ENV, "");
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
  });

  async function expectBlocked(res: Response): Promise<void> {
    expect(res.status).toBe(403);
    const data = (await res.json()) as { code: string; error: string };
    expect(data.code).toBe("BLOCKED_HOST");
    expect(data.error).toContain("private or internal network");
  }

  it("allows a public host and forwards method, headers and body", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response("ok"));

    const res = await POST(
      jsonRequest({
        url: "https://api.example.com/items",
        method: "post",
        headers: { "X-Key": "1" },
        body: "{}",
      }),
    );

    expect(res.status).toBe(200);
    expect(((await res.json()) as { body: string }).body).toBe("ok");
    const [target, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(String(target)).toBe("https://api.example.com/items");
    expect(init).toMatchObject({ method: "POST", body: "{}" });
    expect(new Headers(init?.headers).get("x-key")).toBe("1");
  });

  it.each([
    "http://127.0.0.1:3000/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
  ])("blocks private IP literal %s without fetching", async (url) => {
    await expectBlocked(await POST(jsonRequest({ url, method: "GET" })));
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("blocks a hostname that resolves to a private address", async () => {
    dnsLookup.mockResolvedValueOnce([{ address: "10.0.0.5", family: 4 }]);

    const res = await POST(
      jsonRequest({ url: "https://internal.example.com/", method: "GET" }),
    );

    await expectBlocked(res);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("blocks a redirect from a public host to a private address", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data/" },
      }),
    );

    const res = await POST(
      jsonRequest({ url: "https://example.com/hop", method: "GET" }),
    );

    await expectBlocked(res);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("follows a public redirect, turning a 303 POST into a GET", async () => {
    vi.mocked(globalThis.fetch)
      .mockResolvedValueOnce(
        new Response(null, {
          status: 303,
          headers: { Location: "https://cdn.example.com/result" },
        }),
      )
      .mockResolvedValueOnce(new Response("done"));

    const res = await POST(
      jsonRequest({
        url: "https://example.com/submit",
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "x" },
        body: "{}",
      }),
    );

    expect(res.status).toBe(200);
    const [target, init] = vi.mocked(globalThis.fetch).mock.calls[1];
    expect(String(target)).toBe("https://cdn.example.com/result");
    expect(init).toMatchObject({ method: "GET", body: undefined });
    const sent = new Headers(init?.headers);
    expect(sent.has("content-type")).toBe(false);
    expect(sent.has("authorization")).toBe(false);
  });

  it("returns 502 when the redirect limit is exceeded", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "https://example.com/loop" },
      }),
    );

    const res = await POST(
      jsonRequest({ url: "https://example.com/loop", method: "GET" }),
    );

    expect(res.status).toBe(502);
    expect(((await res.json()) as { code: string }).code).toBe(
      "UPSTREAM_ERROR",
    );
  });

  it("allows private targets in production when the opt-in flag is set", async () => {
    vi.stubEnv(ALLOW_PRIVATE_NETWORK_ENV, "true");
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response("local"));

    const res = await POST(
      jsonRequest({ url: "http://127.0.0.1:3000/", method: "GET" }),
    );

    expect(res.status).toBe(200);
    expect(dnsLookup).not.toHaveBeenCalled();
  });

  it("allows private targets outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response("local"));

    const res = await POST(
      jsonRequest({ url: "http://localhost:3000/", method: "GET" }),
    );

    expect(res.status).toBe(200);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "http://localhost:3000/",
      expect.objectContaining({ redirect: "follow" }),
    );
  });
});
