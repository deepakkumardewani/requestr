import { describe, expect, it } from "vitest";
import type { ResponseData } from "@/types";
import type { ChainAssertion } from "@/types/chain";
import {
  ASSERTION_TEXT_MAX_CHARS,
  MAX_ASSERTIONS_EVALUATED,
  MAX_SCHEMA_ASSERTIONS_EVALUATED,
  assertionsSummary,
  describeAssertion,
  evaluateAllAssertions,
  evaluateAssertionsForReport,
  evaluateAssertion,
  evaluateSchemaAssertion,
  getOperatorsForSource,
} from "./chainAssertions";

function response(overrides: Partial<ResponseData> = {}): ResponseData {
  return {
    status: 200,
    statusText: "OK",
    headers: { "X-Test": "1" },
    body: '{"id":42,"name":"Ada"}',
    duration: 0,
    size: 0,
    url: "",
    method: "GET",
    timestamp: 0,
    ...overrides,
  };
}

function assert(
  overrides: Partial<ChainAssertion> & Pick<ChainAssertion, "id" | "operator">,
): ChainAssertion {
  return {
    id: overrides.id,
    operator: overrides.operator,
    source: overrides.source ?? "status",
    sourcePath: overrides.sourcePath,
    expectedValue: overrides.expectedValue,
    enabled: overrides.enabled ?? true,
    schema: overrides.schema,
  };
}

describe("evaluateAssertion", () => {
  it("compares status with eq / neq", () => {
    const res = response({ status: 201 });
    expect(
      evaluateAssertion(
        assert({ id: "1", operator: "eq", expectedValue: "201" }),
        res,
      ),
    ).toEqual({ passed: true, actual: "201" });
    expect(
      evaluateAssertion(
        assert({ id: "1", operator: "neq", expectedValue: "200" }),
        res,
      ),
    ).toEqual({ passed: true, actual: "201" });
  });

  it("reads jsonpath and supports contains / not_contains", () => {
    const res = response();
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "contains",
          source: "jsonpath",
          sourcePath: "$.name",
          expectedValue: "Ad",
        }),
        res,
      ).passed,
    ).toBe(true);
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "not_contains",
          source: "jsonpath",
          sourcePath: "$.name",
          expectedValue: "zzz",
        }),
        res,
      ).passed,
    ).toBe(true);
  });

  it("returns not_contains true when jsonpath misses", () => {
    const res = response({ body: "{}" });
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "not_contains",
          source: "jsonpath",
          sourcePath: "$.missing",
          expectedValue: "x",
        }),
        res,
      ).passed,
    ).toBe(true);
  });

  it("header source is case-insensitive on key", () => {
    const res = response({
      headers: { "X-Auth": "Bearer z" },
    });
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "eq",
          source: "header",
          sourcePath: "x-auth",
          expectedValue: "Bearer z",
        }),
        res,
      ).passed,
    ).toBe(true);
  });

  it("gt / lt compare numeric strings", () => {
    const res = response({ body: '{"n":"10"}' });
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "gt",
          source: "jsonpath",
          sourcePath: "$.n",
          expectedValue: "3",
        }),
        res,
      ).passed,
    ).toBe(true);
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "lt",
          source: "jsonpath",
          sourcePath: "$.n",
          expectedValue: "99",
        }),
        res,
      ).passed,
    ).toBe(true);
  });

  it("exists / not_exists reflect null extraction", () => {
    const res = response({ body: "{}" });
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "exists",
          source: "jsonpath",
          sourcePath: "$.x",
        }),
        res,
      ).passed,
    ).toBe(false);
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "not_exists",
          source: "jsonpath",
          sourcePath: "$.x",
        }),
        res,
      ).passed,
    ).toBe(true);
  });

  it("matches_regex passes or fails and invalid regex yields failure", () => {
    const res = response({ body: '{"email":"a@b.c"}' });
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "matches_regex",
          source: "jsonpath",
          sourcePath: "$.email",
          expectedValue: "^[^@]+@",
        }),
        res,
      ).passed,
    ).toBe(true);
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "matches_regex",
          source: "jsonpath",
          sourcePath: "$.email",
          expectedValue: "[",
        }),
        res,
      ).passed,
    ).toBe(false);
  });

  it("invalid JSON body yields null actual for jsonpath", () => {
    const res = response({ body: "not json" });
    expect(
      evaluateAssertion(
        assert({
          id: "1",
          operator: "eq",
          source: "jsonpath",
          sourcePath: "$.x",
          expectedValue: "1",
        }),
        res,
      ),
    ).toEqual({ passed: false, actual: null });
  });
});

describe("evaluateAllAssertions", () => {
  it("skips disabled assertions", () => {
    const res = response({ status: 404 });
    const results = evaluateAllAssertions(
      [
        assert({ id: "a", operator: "eq", expectedValue: "404" }),
        assert({
          id: "b",
          operator: "eq",
          expectedValue: "200",
          enabled: false,
        }),
      ],
      res,
    );
    expect(results).toHaveLength(1);
    expect(results[0].assertionId).toBe("a");
  });
});

describe("getOperatorsForSource", () => {
  it("returns only exists/not_exists for schema", () => {
    expect(getOperatorsForSource("schema")).toEqual(["exists", "not_exists"]);
  });

  it("excludes string-only operators for status", () => {
    const ops = getOperatorsForSource("status");
    expect(ops).toEqual(expect.arrayContaining(["eq", "neq"]));
    expect(ops).not.toContain("contains");
    expect(ops).not.toContain("not_contains");
    expect(ops).not.toContain("matches_regex");
  });

  it("returns the full operator set for jsonpath/header", () => {
    expect(getOperatorsForSource("jsonpath").length).toBeGreaterThan(2);
    expect(getOperatorsForSource("header").length).toBeGreaterThan(2);
  });
});

describe("evaluateSchemaAssertion", () => {
  const schema = JSON.stringify({
    type: "object",
    required: ["id"],
    properties: { id: { type: "number" } },
  });

  it("passes when the response matches the schema and operator is exists", async () => {
    const res = response({ body: '{"id":42,"name":"Ada"}' });
    const result = await evaluateSchemaAssertion(
      assert({ id: "1", operator: "exists", source: "schema", schema }),
      res,
    );
    expect(result).toEqual({ passed: true, actual: "valid" });
  });

  it("fails when the response doesn't match the schema and operator is exists", async () => {
    const res = response({ body: '{"name":"Ada"}' });
    const result = await evaluateSchemaAssertion(
      assert({ id: "1", operator: "exists", source: "schema", schema }),
      res,
    );
    expect(result.passed).toBe(false);
    expect(result.actual).not.toBe("valid");
  });

  it("inverts the outcome for not_exists", async () => {
    const res = response({ body: '{"name":"Ada"}' });
    const result = await evaluateSchemaAssertion(
      assert({ id: "1", operator: "not_exists", source: "schema", schema }),
      res,
    );
    expect(result.passed).toBe(true);
  });

  it("fails gracefully when the response body isn't JSON", async () => {
    const res = response({ body: "not json" });
    const result = await evaluateSchemaAssertion(
      assert({ id: "1", operator: "exists", source: "schema", schema }),
      res,
    );
    expect(result).toEqual({
      passed: false,
      actual: "response body is not valid JSON",
    });
  });
});

describe("assertionsSummary", () => {
  it("aggregates pass and fail counts", () => {
    expect(
      assertionsSummary([
        { assertionId: "a", passed: true, actual: "1" },
        { assertionId: "b", passed: false, actual: null },
        { assertionId: "c", passed: true, actual: "x" },
      ]),
    ).toEqual({ passed: 2, failed: 1, total: 3 });
  });
});

describe("describeAssertion", () => {
  it("[success] joins source, path and operator, skipping an absent path", () => {
    expect(
      describeAssertion(assert({ id: "a", operator: "exists", source: "jsonpath", sourcePath: "$.id" })),
    ).toBe("jsonpath $.id exists");
    expect(describeAssertion(assert({ id: "b", operator: "eq" }))).toBe("status eq");
  });
});

describe("evaluateAssertionsForReport", () => {
  it("[success] reports a pass and a fail per assertion with expected and actual", async () => {
    const report = await evaluateAssertionsForReport(
      [
        assert({ id: "ok", operator: "eq", expectedValue: "200" }),
        assert({ id: "bad", operator: "eq", source: "jsonpath", sourcePath: "$.name", expectedValue: "Bob" }),
      ],
      response(),
    );
    expect(report.entries).toEqual([
      { id: "ok", name: "status eq", passed: true, expected: "200", actual: "200" },
      { id: "bad", name: "jsonpath $.name eq", passed: false, expected: "Bob", actual: "Ada" },
    ]);
    expect(report.results).toEqual([
      { assertionId: "ok", passed: true, actual: "200" },
      { assertionId: "bad", passed: false, actual: "Ada" },
    ]);
    expect(report.skipped).toBe(0);
  });

  it("[empty] returns an empty report for no assertions", async () => {
    expect(await evaluateAssertionsForReport([], response())).toEqual({
      results: [],
      entries: [],
      skipped: 0,
    });
  });

  it("[success] leaves disabled assertions out and reports a null expected value", async () => {
    const report = await evaluateAssertionsForReport(
      [
        assert({ id: "off", operator: "eq", expectedValue: "500", enabled: false }),
        assert({ id: "on", operator: "exists" }),
      ],
      response(),
    );
    expect(report.entries).toEqual([
      { id: "on", name: "status exists", passed: true, expected: null, actual: "200" },
    ]);
    expect(report.skipped).toBe(0);
  });

  it("[success] evaluates a schema assertion against the body", async () => {
    const report = await evaluateAssertionsForReport(
      [
        assert({ id: "s1", operator: "exists", source: "schema", schema: '{"type":"object","required":["id"]}' }),
        assert({ id: "s2", operator: "exists", source: "schema", schema: '{"type":"array"}' }),
      ],
      response(),
    );
    expect(report.entries.map(({ id, passed, actual }) => ({ id, passed, actual }))).toEqual([
      { id: "s1", passed: true, actual: "valid" },
      { id: "s2", passed: false, actual: expect.not.stringMatching(/^valid$/) },
    ]);
    expect(report.entries.every((entry) => entry.error === undefined)).toBe(true);
  });

  it("[invalid] turns an oversized schema into an error entry", async () => {
    const big = JSON.stringify({ description: "x".repeat(50_001) });
    const report = await evaluateAssertionsForReport(
      [assert({ id: "big", operator: "exists", source: "schema", schema: big })],
      response(),
    );
    expect(report.entries[0]).toMatchObject({ passed: false, actual: null, error: "schema is too large" });
  });

  it("[invalid] turns a schema with a remote $ref into an error entry", async () => {
    const report = await evaluateAssertionsForReport(
      [
        assert({
          id: "ref",
          operator: "exists",
          source: "schema",
          schema: '{"$ref":"https://evil.test/schema.json"}',
        }),
      ],
      response(),
    );
    expect(report.entries[0]).toMatchObject({ passed: false, actual: null });
    expect(report.entries[0].error).toBeTruthy();
    expect(report.entries[0].error).not.toBe("schema is too large");
  });

  it("[invalid] turns a throwing assertion into an error entry and keeps evaluating", async () => {
    const throwing = {
      ...assert({ id: "boom", operator: "exists", source: "schema" }),
      get schema(): string {
        throw new Error("schema getter exploded");
      },
    } as ChainAssertion;
    const report = await evaluateAssertionsForReport(
      [throwing, assert({ id: "after", operator: "eq", expectedValue: "200" })],
      response(),
    );
    expect(report.entries[0]).toMatchObject({
      id: "boom",
      passed: false,
      actual: null,
      error: "schema getter exploded",
    });
    expect(report.entries[1]).toMatchObject({ id: "after", passed: true });
  });

  it("[invalid] uses a generic message when a non-Error is thrown", async () => {
    const throwing = {
      ...assert({ id: "boom", operator: "exists", source: "schema" }),
      get schema(): string {
        throw "plain string";
      },
    } as ChainAssertion;
    const report = await evaluateAssertionsForReport([throwing], response());
    expect(report.entries[0]).toMatchObject({ passed: false, error: "evaluation failed" });
  });

  it("[boundary] evaluates at most the cap and reports the rest as skipped", async () => {
    const total = MAX_ASSERTIONS_EVALUATED + 7;
    const many = Array.from({ length: total }, (_, i) =>
      assert({ id: `a${i}`, operator: "eq", expectedValue: "200" }),
    );
    const report = await evaluateAssertionsForReport(many, response());
    expect(report.entries).toHaveLength(MAX_ASSERTIONS_EVALUATED);
    expect(report.results).toHaveLength(MAX_ASSERTIONS_EVALUATED);
    expect(report.skipped).toBe(7);
  });

  it("[boundary] does not count disabled assertions toward skipped", async () => {
    const many = Array.from({ length: MAX_ASSERTIONS_EVALUATED }, (_, i) =>
      assert({ id: `a${i}`, operator: "eq", expectedValue: "200" }),
    );
    const report = await evaluateAssertionsForReport(
      [...many, assert({ id: "off", operator: "eq", enabled: false })],
      response(),
    );
    expect(report.skipped).toBe(0);
  });

  it("[boundary] marks schema assertions beyond the schema cap as not evaluated", async () => {
    const schemas = Array.from({ length: MAX_SCHEMA_ASSERTIONS_EVALUATED + 2 }, (_, i) =>
      assert({ id: `s${i}`, operator: "exists", source: "schema", schema: '{"type":"object"}' }),
    );
    const report = await evaluateAssertionsForReport(schemas, response());
    const evaluated = report.entries.slice(0, MAX_SCHEMA_ASSERTIONS_EVALUATED);
    const over = report.entries.slice(MAX_SCHEMA_ASSERTIONS_EVALUATED);
    expect(evaluated.every((entry) => entry.passed && entry.error === undefined)).toBe(true);
    expect(over).toHaveLength(2);
    expect(over.every((entry) => !entry.passed && entry.actual === null && entry.error === "not evaluated")).toBe(true);
  });

  it("[boundary] clips long expected and actual text and leaves text at the limit alone", async () => {
    const longValue = "y".repeat(ASSERTION_TEXT_MAX_CHARS + 50);
    const exact = "z".repeat(ASSERTION_TEXT_MAX_CHARS);
    const report = await evaluateAssertionsForReport(
      [
        assert({ id: "long", operator: "eq", source: "header", sourcePath: "x-long", expectedValue: longValue }),
        assert({ id: "exact", operator: "eq", source: "header", sourcePath: "x-exact", expectedValue: exact }),
      ],
      response({ headers: { "X-Long": longValue, "X-Exact": exact } }),
    );
    const clipped = `${"y".repeat(ASSERTION_TEXT_MAX_CHARS)}…`;
    expect(report.entries[0]).toMatchObject({ passed: true, expected: clipped, actual: clipped });
    expect(report.entries[1]).toMatchObject({ passed: true, expected: exact, actual: exact });
  });
});
