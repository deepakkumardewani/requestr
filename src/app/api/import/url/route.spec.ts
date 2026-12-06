import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GuardedFetchResult } from "@/lib/server/guardedFetch";

const guardedFetchText = vi.fn<(url: string) => Promise<GuardedFetchResult>>();
const consumeRateLimit = vi.fn();

vi.mock("@/lib/server/guardedFetch", () => ({
  guardedFetchText: (url: string) => guardedFetchText(url),
}));

vi.mock("@/lib/relay/server/rateLimit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/relay/server/rateLimit")>()),
  consumeRateLimit: (...args: unknown[]) => consumeRateLimit(...args),
}));

const { POST } = await import("./route");

const ORIGIN = "https://requestly.localhost";
const HOST = "requestly.localhost";

function importRequest(
  body: unknown,
  headers: Record<string, string> = { origin: ORIGIN, host: HOST },
): Request {
  return new Request(`${ORIGIN}/api/import/url`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  guardedFetchText.mockReset();
  consumeRateLimit.mockReset();
  consumeRateLimit.mockResolvedValue({ allowed: true });
});

describe("POST /api/import/url", () => {
  it("returns the fetched text and final URL", async () => {
    guardedFetchText.mockResolvedValue({
      ok: true,
      text: '{"openapi":"3.0.0"}',
      finalUrl: "https://dummyjson.com/openapi.json",
    });
    const res = await POST(
      importRequest({ url: "https://dummyjson.com/openapi.json" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      text: '{"openapi":"3.0.0"}',
      finalUrl: "https://dummyjson.com/openapi.json",
    });
  });

  it.each([
    ["INVALID_URL", 400],
    ["BLOCKED_HOST", 403],
    ["TOO_LARGE", 413],
    ["TIMEOUT", 504],
    ["TOO_MANY_REDIRECTS", 502],
    ["NETWORK_ERROR", 502],
  ] as const)("maps %s to HTTP %i", async (code, status) => {
    guardedFetchText.mockResolvedValue({ ok: false, code, message: "why" });
    const res = await POST(importRequest({ url: "https://x.test/" }));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: "why", code });
  });

  it("passes the upstream status through for HTTP errors", async () => {
    guardedFetchText.mockResolvedValue({
      ok: false,
      code: "UPSTREAM_HTTP",
      message: "The server responded with 404 Not Found.",
      upstreamStatus: 404,
    });
    const res = await POST(importRequest({ url: "https://x.test/missing" }));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      code: "UPSTREAM_HTTP",
      upstreamStatus: 404,
    });
  });

  it.each([
    ["malformed JSON", "{"],
    ["a missing url", {}],
    ["a non-string url", { url: 42 }],
    ["a blank url", { url: "   " }],
    ["an oversized url", { url: `https://x.test/${"a".repeat(3000)}` }],
  ])("rejects %s without fetching", async (_label, body) => {
    const res = await POST(importRequest(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_PAYLOAD" });
    expect(guardedFetchText).not.toHaveBeenCalled();
  });

  it("refuses cross-origin callers", async () => {
    const res = await POST(
      importRequest(
        { url: "https://x.test/" },
        { origin: "https://evil.test", host: HOST },
      ),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "FORBIDDEN" });
    expect(guardedFetchText).not.toHaveBeenCalled();
  });

  it("rate-limits by caller", async () => {
    consumeRateLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 30,
    });
    const res = await POST(importRequest({ url: "https://x.test/" }));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: "RATE_LIMITED" });
    expect(guardedFetchText).not.toHaveBeenCalled();
  });
});
