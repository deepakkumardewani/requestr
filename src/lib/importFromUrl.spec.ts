import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchSpecFromUrl,
  fileNameFromUrl,
  IMPORT_URL_ENDPOINT,
} from "./importFromUrl";

function mockFetchResponse(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fileNameFromUrl", () => {
  it.each([
    ["https://dummyjson.com/openapi.json", "openapi.json"],
    ["https://api.example.com/v1/spec%20file.yaml?x=1", "spec file.yaml"],
    ["https://api.example.com/", "api.example.com"],
    ["not a url", "imported-spec"],
  ])("labels %s as %s", (url, expected) => {
    expect(fileNameFromUrl(url)).toBe(expected);
  });
});

describe("fetchSpecFromUrl", () => {
  it("posts the trimmed URL and returns the text with a label from the final URL", async () => {
    const fetchMock = mockFetchResponse(200, {
      text: "openapi: 3.0.0",
      finalUrl: "https://cdn.example.com/specs/api.yaml",
    });
    const result = await fetchSpecFromUrl("  https://example.com/spec  ");

    expect(result).toEqual({
      ok: true,
      text: "openapi: 3.0.0",
      fileName: "api.yaml",
    });
    const [endpoint, init] = fetchMock.mock.calls[0];
    expect(endpoint).toBe(IMPORT_URL_ENDPOINT);
    expect(JSON.parse(init.body)).toEqual({ url: "https://example.com/spec" });
  });

  it("turns an upstream 404 into a plain-language message", async () => {
    mockFetchResponse(502, {
      error: "The server responded with 404 Not Found.",
      code: "UPSTREAM_HTTP",
      upstreamStatus: 404,
    });
    const result = await fetchSpecFromUrl("https://example.com/missing");
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining("404"),
    });
  });

  it("passes other server errors through", async () => {
    mockFetchResponse(413, {
      error: "The file is larger than the 10 MB import limit.",
      code: "TOO_LARGE",
    });
    const result = await fetchSpecFromUrl("https://example.com/huge");
    expect(result).toEqual({
      ok: false,
      error: "The file is larger than the 10 MB import limit.",
    });
  });

  it("falls back to the HTTP status when the reply is not JSON", async () => {
    mockFetchResponse(500, "<html>oops</html>");
    const result = await fetchSpecFromUrl("https://example.com/spec");
    expect(result).toEqual({
      ok: false,
      error: "Import failed (HTTP 500). Try again.",
    });
  });
});
