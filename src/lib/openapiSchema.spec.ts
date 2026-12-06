import { describe, expect, it } from "vitest";
import { exampleFromSchema, resolveRef } from "./openapiSchema";

describe("resolveRef", () => {
  const doc = {
    components: {
      schemas: {
        A: { $ref: "#/components/schemas/B" },
        B: { type: "string", example: "b" },
        "x/y": { example: "slash" },
      },
    },
  };

  it("follows chained local refs", () => {
    expect(resolveRef(doc, { $ref: "#/components/schemas/A" })).toEqual({
      type: "string",
      example: "b",
    });
  });

  it("decodes ~1 in pointer segments", () => {
    expect(resolveRef(doc, { $ref: "#/components/schemas/x~1y" })).toEqual({
      example: "slash",
    });
  });

  it("returns undefined for remote and missing refs", () => {
    expect(resolveRef(doc, { $ref: "https://evil.test/s.json#/A" })).toBeUndefined();
    expect(resolveRef(doc, { $ref: "#/components/schemas/Missing" })).toBeUndefined();
  });

  it("returns non-ref nodes unchanged", () => {
    expect(resolveRef(doc, { type: "object" })).toEqual({ type: "object" });
  });

  it("gives up on a ref cycle", () => {
    const cyclic = { a: { $ref: "#/b" }, b: { $ref: "#/a" } };
    expect(resolveRef(cyclic, { $ref: "#/a" })).toBeUndefined();
  });
});

describe("exampleFromSchema", () => {
  it("uses example, then default", () => {
    expect(exampleFromSchema({}, { example: 1, default: 2 })).toBe(1);
    expect(exampleFromSchema({}, { default: 2 })).toBe(2);
  });

  it("builds objects from property examples and skips unknown ones", () => {
    const schema = {
      type: "object",
      properties: { a: { example: "x" }, b: { type: "string" } },
    };
    expect(exampleFromSchema({}, schema)).toEqual({ a: "x" });
  });

  it("returns undefined when nothing has an example", () => {
    expect(
      exampleFromSchema({}, { type: "object", properties: { a: {} } }),
    ).toBeUndefined();
  });

  it("wraps an array item example", () => {
    expect(
      exampleFromSchema({}, { type: "array", items: { example: 3 } }),
    ).toEqual([3]);
  });

  it("merges allOf parts with own properties", () => {
    const doc = { s: { Base: { properties: { id: { example: 1 } } } } };
    const schema = {
      allOf: [{ $ref: "#/s/Base" }],
      properties: { name: { example: "n" } },
    };
    expect(exampleFromSchema(doc, schema)).toEqual({ id: 1, name: "n" });
  });

  it("terminates on a self-referencing schema", () => {
    const doc = {
      s: {
        Node: {
          properties: {
            label: { example: "root" },
            child: { $ref: "#/s/Node" },
          },
        },
      },
    };
    const result = exampleFromSchema(doc, { $ref: "#/s/Node" });
    expect(result).toMatchObject({ label: "root" });
  });
});
