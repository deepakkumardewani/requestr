import { describe, expect, it } from "vitest";
import { OpenApiParseError, parseOpenApi } from "./openapiParser";

describe("parseOpenApi", () => {
  it("parses OpenAPI 3 GET with path param as {{param}}", () => {
    const raw = JSON.stringify({
      openapi: "3.0.0",
      info: { title: "Test API", version: "1" },
      servers: [{ url: "https://api.example.com" }],
      paths: {
        "/users/{id}": {
          get: {
            summary: "Get user",
            parameters: [
              {
                name: "id",
                in: "path",
                required: true,
                schema: { type: "string" },
              },
            ],
          },
        },
      },
    });
    const { collectionName, requests } = parseOpenApi(raw);
    expect(collectionName).toBe("Test API");
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe("GET");
    expect(requests[0].url).toBe("https://api.example.com/users/{{id}}");
    expect(requests[0].name).toBe("Get user");
  });

  it("maps POST with JSON example body", () => {
    const raw = JSON.stringify({
      openapi: "3.0.0",
      info: { title: "B", version: "1" },
      paths: {
        "/items": {
          post: {
            operationId: "createItem",
            requestBody: {
              content: {
                "application/json": {
                  example: { name: "a" },
                },
              },
            },
          },
        },
      },
    });
    const { requests } = parseOpenApi(raw);
    expect(requests[0].method).toBe("POST");
    expect(requests[0].body.type).toBe("json");
    expect(requests[0].body.content).toContain("name");
    expect(requests[0].name).toBe("createItem");
  });

  it("throws OpenApiParseError on invalid spec", () => {
    expect(() => parseOpenApi("{}")).toThrow(OpenApiParseError);
  });

  describe("$ref parameters and schema-built bodies", () => {
    const LOGIN_SCHEMA = {
      type: "object",
      properties: {
        username: { type: "string", example: "emilys" },
        password: { type: "string", example: "emilyspass" },
        note: { type: "string" },
      },
    };

    function specWith(paths: Record<string, unknown>) {
      return JSON.stringify({
        openapi: "3.0.3",
        info: { title: "R", version: "1" },
        servers: [{ url: "https://api.example.com" }],
        components: {
          parameters: {
            q: { name: "q", in: "query", required: true, example: "phone" },
            limit: { name: "limit", in: "query", schema: { default: 30 } },
          },
          schemas: { Login: LOGIN_SCHEMA },
          requestBodies: {
            LoginBody: {
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Login" },
                },
              },
            },
          },
        },
        paths,
      });
    }

    it("resolves $ref params: required enabled, optional disabled but prefilled", () => {
      const raw = specWith({
        "/search": {
          get: {
            parameters: [
              { $ref: "#/components/parameters/q" },
              { $ref: "#/components/parameters/limit" },
            ],
          },
        },
      });
      const [req] = parseOpenApi(raw).requests;
      const byKey = Object.fromEntries(req.params.map((p) => [p.key, p]));
      expect(byKey.q).toMatchObject({ value: "phone", enabled: true });
      expect(byKey.limit).toMatchObject({ value: "30", enabled: false });
    });

    it("imports inline optional params disabled", () => {
      const raw = specWith({
        "/items": {
          get: { parameters: [{ name: "sort", in: "query", example: "asc" }] },
        },
      });
      const [req] = parseOpenApi(raw).requests;
      expect(req.params[0]).toMatchObject({ key: "sort", enabled: false });
    });

    it("builds a JSON body from inline schema property examples", () => {
      const raw = specWith({
        "/login": {
          post: {
            requestBody: {
              content: { "application/json": { schema: LOGIN_SCHEMA } },
            },
          },
        },
      });
      const [req] = parseOpenApi(raw).requests;
      expect(req.body.type).toBe("json");
      expect(JSON.parse(req.body.content)).toEqual({
        username: "emilys",
        password: "emilyspass",
      });
    });

    it("builds a body through a $ref requestBody and $ref schema", () => {
      const raw = specWith({
        "/login": {
          post: { requestBody: { $ref: "#/components/requestBodies/LoginBody" } },
        },
      });
      const [req] = parseOpenApi(raw).requests;
      expect(JSON.parse(req.body.content)).toMatchObject({ username: "emilys" });
    });

    it("prefers the media-type example over the schema", () => {
      const raw = specWith({
        "/login": {
          post: {
            requestBody: {
              content: {
                "application/json": {
                  example: { username: "fixed" },
                  schema: LOGIN_SCHEMA,
                },
              },
            },
          },
        },
      });
      const [req] = parseOpenApi(raw).requests;
      expect(JSON.parse(req.body.content)).toEqual({ username: "fixed" });
    });
  });

  it("imports per-operation security with the global security as fallback (A2)", () => {
    const raw = JSON.stringify({
      openapi: "3.0.0",
      info: { title: "Sec" },
      servers: [{ url: "https://api.test" }],
      security: [{ key: [] }],
      components: {
        securitySchemes: {
          bearer: { type: "http", scheme: "bearer" },
          key: { type: "apiKey", in: "header", name: "X-Key" },
        },
      },
      paths: {
        "/me": { get: { summary: "Me", security: [{ bearer: [] }] } },
        "/login": { post: { summary: "Login", security: [] } },
        "/items": { get: { summary: "Items" } },
      },
    });
    const byName = Object.fromEntries(
      parseOpenApi(raw).requests.map((r) => [r.name, r.auth]),
    );
    expect(byName.Me).toEqual({ type: "bearer", token: "{{ACCESS_TOKEN}}" });
    expect(byName.Login).toEqual({ type: "none" });
    expect(byName.Items).toMatchObject({ type: "api-key", key: "X-Key" });
  });
});
