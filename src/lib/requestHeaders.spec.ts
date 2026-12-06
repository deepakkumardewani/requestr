import { describe, expect, it } from "vitest";
import {
  authHeaderEntry,
  buildHeaders,
  isAuthHeaderOverridden,
} from "@/lib/requestHeaders";
import type { AuthConfig, BodyConfig, KVPair } from "@/types";

const NO_BODY: BodyConfig = { type: "none", content: "" };
const BEARER: AuthConfig = { type: "bearer", token: "from-auth-tab" };

function row(key: string, value: string, enabled = true): KVPair {
  return { id: key, key, value, enabled };
}

describe("authHeaderEntry", () => {
  it("builds bearer, basic and header api-key entries", () => {
    expect(authHeaderEntry(BEARER)).toEqual([
      "Authorization",
      "Bearer from-auth-tab",
    ]);
    expect(
      authHeaderEntry({ type: "basic", username: "u", password: "p" }),
    ).toEqual(["Authorization", `Basic ${btoa("u:p")}`]);
    expect(
      authHeaderEntry({
        type: "api-key",
        key: "X-Key",
        value: "v",
        addTo: "header",
      }),
    ).toEqual(["X-Key", "v"]);
  });

  it("returns null for none and query api-key", () => {
    expect(authHeaderEntry({ type: "none" })).toBeNull();
    expect(
      authHeaderEntry({
        type: "api-key",
        key: "k",
        value: "v",
        addTo: "query",
      }),
    ).toBeNull();
  });
});

describe("buildHeaders precedence (A1)", () => {
  it("sends only the explicit Authorization row when bearer auth is also set", () => {
    const headers = buildHeaders({
      auth: BEARER,
      headers: [row("Authorization", "Bearer from-row")],
      body: NO_BODY,
    });
    expect(headers).toEqual({ Authorization: "Bearer from-row" });
  });

  it("matches the header name case-insensitively, so no duplicate is sent", () => {
    const headers = buildHeaders({
      auth: BEARER,
      headers: [row("authorization", "Bearer from-row")],
      body: NO_BODY,
    });
    expect(headers).toEqual({ authorization: "Bearer from-row" });
  });

  it("a disabled row does not override the auth tab", () => {
    const headers = buildHeaders({
      auth: BEARER,
      headers: [row("Authorization", "Bearer from-row", false)],
      body: NO_BODY,
    });
    expect(headers).toEqual({ Authorization: "Bearer from-auth-tab" });
  });

  it("an api-key row with the same header name overrides the api-key auth", () => {
    const auth: AuthConfig = {
      type: "api-key",
      key: "X-Api-Key",
      value: "tab",
      addTo: "header",
    };
    const request = { auth, headers: [row("x-api-key", "row")], body: NO_BODY };
    expect(isAuthHeaderOverridden(request)).toBe(true);
    expect(buildHeaders(request)).toEqual({ "x-api-key": "row" });
  });

  it("unrelated rows coexist with auth", () => {
    expect(
      buildHeaders({
        auth: BEARER,
        headers: [row("X-Trace", "1")],
        body: NO_BODY,
      }),
    ).toEqual({ "X-Trace": "1", Authorization: "Bearer from-auth-tab" });
  });

  it("does not add a default Content-Type when a lowercase row exists", () => {
    const headers = buildHeaders({
      auth: { type: "none" },
      headers: [row("content-type", "application/vnd.api+json")],
      body: { type: "json", content: "{}" },
    });
    expect(headers).toEqual({ "content-type": "application/vnd.api+json" });
  });
});
