import { describe, expect, it } from "vitest";
import type { AuthConfig, KVPair, RequestModel } from "@/types";
import {
  authHeaderName,
  injectHeader,
  previewInjectedHeader,
} from "./headerInjection";

const TOKEN = "fresh.jwt.value";

function request(auth: AuthConfig, headers: KVPair[] = []): RequestModel {
  return { auth, headers } as unknown as RequestModel;
}

const header = (key: string, value: string): KVPair => ({
  id: key,
  key,
  value,
  enabled: true,
});

describe("authHeaderName", () => {
  it("names Authorization for bearer and basic auth", () => {
    expect(authHeaderName({ type: "bearer", token: "" })).toBe("authorization");
    expect(
      authHeaderName({ type: "basic", username: "u", password: "p" }),
    ).toBe("authorization");
  });

  it("names the key for an API key sent as a header, lower-cased", () => {
    expect(
      authHeaderName({ type: "api-key", key: "X-Api-Key", value: "", addTo: "header" }),
    ).toBe("x-api-key");
  });

  it("is null when auth writes no header", () => {
    expect(authHeaderName({ type: "none" })).toBeNull();
    expect(
      authHeaderName({ type: "api-key", key: "k", value: "", addTo: "query" }),
    ).toBeNull();
  });
});

describe("injectHeader precedence over the request's own auth", () => {
  it("[bearer] replaces the saved token instead of adding a header the auth would overwrite", () => {
    const req = request({ type: "bearer", token: "{{ACCESS_TOKEN}}" });
    injectHeader(req, "Authorization", TOKEN);
    expect(req.auth).toEqual({ type: "bearer", token: TOKEN });
    expect(req.headers).toHaveLength(0);
  });

  it("[bearer] strips a leading Bearer scheme so it is not doubled", () => {
    const req = request({ type: "bearer", token: "old" });
    injectHeader(req, "Authorization", `bearer  ${TOKEN}`);
    expect(req.auth).toEqual({ type: "bearer", token: TOKEN });
  });

  it("[bearer] matches the header name case-insensitively", () => {
    const req = request({ type: "bearer", token: "old" });
    injectHeader(req, "authorization", TOKEN);
    expect(req.auth).toEqual({ type: "bearer", token: TOKEN });
  });

  it("[api-key] replaces the key's value when the injection targets its header", () => {
    const req = request({ type: "api-key", key: "X-Api-Key", value: "old", addTo: "header" });
    injectHeader(req, "x-api-key", TOKEN);
    expect(req.auth).toEqual({ type: "api-key", key: "X-Api-Key", value: TOKEN, addTo: "header" });
    expect(req.headers).toHaveLength(0);
  });

  it("[basic] drops auth for the run and sends the injected header verbatim", () => {
    const req = request({ type: "basic", username: "u", password: "p" });
    injectHeader(req, "Authorization", "Basic abc=");
    expect(req.auth).toEqual({ type: "none" });
    expect(req.headers).toEqual([
      expect.objectContaining({ key: "Authorization", value: "Basic abc=", enabled: true }),
    ]);
  });

  it("[no auth] sends the Authorization value exactly as injected", () => {
    const req = request({ type: "none" });
    injectHeader(req, "Authorization", TOKEN);
    expect(req.auth).toEqual({ type: "none" });
    expect(req.headers[0]).toMatchObject({ key: "Authorization", value: TOKEN });
  });

  it("leaves auth alone for a header the auth does not write", () => {
    const req = request({ type: "bearer", token: "keep" });
    injectHeader(req, "X-Trace", "t1");
    expect(req.auth).toEqual({ type: "bearer", token: "keep" });
    expect(req.headers[0]).toMatchObject({ key: "X-Trace", value: "t1" });
  });

  it("updates an existing header of any case in place and re-enables it", () => {
    const existing = { ...header("x-trace", "old"), enabled: false };
    const req = request({ type: "none" }, [existing]);
    injectHeader(req, "X-Trace", "new");
    expect(req.headers).toEqual([{ ...existing, value: "new", enabled: true }]);
  });
});

describe("previewInjectedHeader", () => {
  it("shows the Bearer prefix the request's Bearer auth adds", () => {
    expect(
      previewInjectedHeader({ type: "bearer", token: "x" }, "Authorization", "{{t}}"),
    ).toBe("Authorization: Bearer {{t}}");
  });

  it("shows the raw value for Basic auth, no auth and unrelated headers", () => {
    const basic = { type: "basic", username: "u", password: "p" } as const;
    expect(previewInjectedHeader(basic, "Authorization", "{{t}}")).toBe("Authorization: {{t}}");
    expect(previewInjectedHeader(undefined, "Authorization", "{{t}}")).toBe("Authorization: {{t}}");
    expect(previewInjectedHeader({ type: "bearer", token: "x" }, "X-Trace", "{{t}}")).toBe(
      "X-Trace: {{t}}",
    );
  });
});
