import { describe, expect, it } from "vitest";
import {
  authForOperation,
  IMPORTED_API_KEY,
  IMPORTED_BEARER_TOKEN,
  schemeToAuth,
} from "@/lib/openapiSecurity";

const BEARER_SCHEMES = {
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer" },
      cookieAuth: { type: "apiKey", in: "cookie", name: "accessToken" },
      keyAuth: { type: "apiKey", in: "header", name: "X-Api-Key" },
      basicAuth: { type: "http", scheme: "basic" },
    },
  },
};

describe("schemeToAuth", () => {
  it("maps http bearer, oauth2 and openIdConnect to a bearer env placeholder", () => {
    for (const scheme of [
      { type: "http", scheme: "Bearer" },
      { type: "oauth2" },
      { type: "openIdConnect" },
    ]) {
      expect(schemeToAuth(scheme)).toEqual({
        type: "bearer",
        token: IMPORTED_BEARER_TOKEN,
      });
    }
  });

  it("maps http basic and Swagger 2 basic to basic auth", () => {
    expect(schemeToAuth({ type: "basic" })?.type).toBe("basic");
    expect(schemeToAuth({ type: "http", scheme: "basic" })?.type).toBe("basic");
  });

  it("maps header and query api keys, and skips cookie keys", () => {
    expect(schemeToAuth({ type: "apiKey", in: "query", name: "key" })).toEqual({
      type: "api-key",
      key: "key",
      value: IMPORTED_API_KEY,
      addTo: "query",
    });
    expect(schemeToAuth({ type: "apiKey", in: "cookie", name: "c" })).toBeNull();
  });
});

describe("authForOperation", () => {
  it("uses the operation's security, skipping alternatives the auth tab cannot express", () => {
    const op = { security: [{ cookieAuth: [] }, { bearerAuth: [] }] };
    expect(authForOperation(BEARER_SCHEMES, op)).toEqual({
      type: "bearer",
      token: IMPORTED_BEARER_TOKEN,
    });
  });

  it("falls back to the global security", () => {
    const doc = { ...BEARER_SCHEMES, security: [{ keyAuth: [] }] };
    expect(authForOperation(doc, {})).toMatchObject({
      type: "api-key",
      key: "X-Api-Key",
    });
  });

  it("treats an operation's empty security as no auth, even with a global one", () => {
    const doc = { ...BEARER_SCHEMES, security: [{ bearerAuth: [] }] };
    expect(authForOperation(doc, { security: [] })).toEqual({ type: "none" });
  });

  it("returns none when nothing is declared or the scheme is unknown", () => {
    expect(authForOperation(BEARER_SCHEMES, {})).toEqual({ type: "none" });
    expect(
      authForOperation(BEARER_SCHEMES, { security: [{ missing: [] }] }),
    ).toEqual({ type: "none" });
  });

  it("reads Swagger 2 securityDefinitions and resolves $ref schemes", () => {
    const doc = {
      securityDefinitions: { basic: { $ref: "#/x-shared/basic" } },
      "x-shared": { basic: { type: "basic" } },
    };
    expect(authForOperation(doc, { security: [{ basic: [] }] }).type).toBe(
      "basic",
    );
  });
});
