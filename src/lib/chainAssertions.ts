import { firstJsonPathMatch, tryParseJson } from "@/lib/chainJson";
import { findUnsafeSchemaFeature, validateSchema } from "@/lib/schemaValidator";
import type { ResponseData } from "@/types";
import type {
  AssertionOperator,
  AssertionResult,
  ChainAssertion,
} from "@/types/chain";

/**
 * Extract the actual value for an assertion based on its source type.
 */
function extractActualValue(
  assertion: ChainAssertion,
  response: ResponseData,
): string | null {
  if (assertion.source === "status") {
    return String(response.status);
  }

  if (assertion.source === "jsonpath") {
    if (!assertion.sourcePath) return null;
    const parsed = tryParseJson(response.body, undefined);
    const match = firstJsonPathMatch(parsed, assertion.sourcePath);
    return match === undefined ? null : String(match);
  }

  if (assertion.source === "header") {
    if (!assertion.sourcePath) return null;
    const lowerKey = assertion.sourcePath.toLowerCase();
    const entry = Object.entries(response.headers).find(
      ([k]) => k.toLowerCase() === lowerKey,
    );
    return entry ? entry[1] : null;
  }

  // "schema" is validated asynchronously (AJV) — see `evaluateSchemaAssertion`.
  // It has no meaningful synchronous "actual" value.
  return null;
}

/**
 * Evaluate a single assertion against a response.
 * Returns the pass/fail result and the actual value that was tested.
 */
export function evaluateAssertion(
  assertion: ChainAssertion,
  response: ResponseData,
): { passed: boolean; actual: string | null } {
  const actual = extractActualValue(assertion, response);
  const expected = assertion.expectedValue ?? "";

  let passed = false;

  switch (assertion.operator) {
    case "eq":
      passed = actual === expected;
      break;
    case "neq":
      passed = actual !== expected;
      break;
    case "contains":
      passed = actual?.includes(expected) ?? false;
      break;
    case "not_contains":
      passed = actual === null || !actual.includes(expected);
      break;
    case "gt": {
      const numActual = parseFloat(actual ?? "");
      const numExpected = parseFloat(expected);
      passed =
        !Number.isNaN(numActual) &&
        !Number.isNaN(numExpected) &&
        numActual > numExpected;
      break;
    }
    case "lt": {
      const numActual = parseFloat(actual ?? "");
      const numExpected = parseFloat(expected);
      passed =
        !Number.isNaN(numActual) &&
        !Number.isNaN(numExpected) &&
        numActual < numExpected;
      break;
    }
    case "exists":
      passed = actual !== null;
      break;
    case "not_exists":
      passed = actual === null;
      break;
    case "matches_regex": {
      try {
        passed = actual !== null && new RegExp(expected).test(actual);
      } catch {
        // Invalid regex — treat as failure
        passed = false;
      }
      break;
    }
  }

  return { passed, actual };
}

/**
 * Evaluate all enabled assertions against a response.
 */
export function evaluateAllAssertions(
  assertions: ChainAssertion[],
  response: ResponseData,
): AssertionResult[] {
  return assertions
    .filter((a) => a.enabled)
    .map((a) => {
      try {
        const { passed, actual } = evaluateAssertion(a, response);
        return { assertionId: a.id, passed, actual };
      } catch (err) {
        // Unexpected evaluation error — count as failure
        console.error("Assertion evaluation error", { assertionId: a.id, err });
        return { assertionId: a.id, passed: false, actual: null };
      }
    });
}

/** Sentinel distinguishing unparseable bodies from a literal JSON `null`. */
const NOT_JSON = Symbol("not-json");

/**
 * Evaluate a "schema" assertion — validates the response body (parsed as JSON)
 * against `assertion.schema` using the same AJV-based validator the Validate
 * block uses (`src/lib/schemaValidator.ts`). This lets a node validate itself
 * without a separate Validate block.
 *
 * `exists` means "the response matches the schema"; `not_exists` inverts that.
 * The `actual` value is the first validation error message, or `"valid"` when
 * the response conforms.
 */
export async function evaluateSchemaAssertion(
  assertion: ChainAssertion,
  response: ResponseData,
): Promise<{ passed: boolean; actual: string | null }> {
  const data = tryParseJson(response.body, NOT_JSON);
  if (data === NOT_JSON) {
    return { passed: false, actual: "response body is not valid JSON" };
  }

  const result = await validateSchema(data, assertion.schema ?? "{}");
  const actual = result.valid
    ? "valid"
    : (result.errors[0]?.message ?? "invalid");

  const matchesSchema = result.valid;
  const passed =
    assertion.operator === "not_exists" ? !matchesSchema : matchesSchema;

  return { passed, actual };
}

/**
 * Summarise assertion results into pass/fail/total counts.
 */
export function assertionsSummary(results: AssertionResult[]): {
  passed: number;
  failed: number;
  total: number;
} {
  const passed = results.filter((r) => r.passed).length;
  return { passed, failed: results.length - passed, total: results.length };
}

// ── Operator registry ─────────────────────────────────────────────────────────

/** All valid assertion operators in display order. */
const ALL_ASSERTION_OPERATORS: AssertionOperator[] = [
  "eq",
  "neq",
  "contains",
  "not_contains",
  "gt",
  "lt",
  "exists",
  "not_exists",
  "matches_regex",
];

/** Operators that don't require an expected value. */
export const NO_VALUE_OPERATORS = new Set<AssertionOperator>([
  "exists",
  "not_exists",
]);

/** Operators that only make sense for strings; hidden for numeric sources like status. */
const STRING_ONLY_OPERATORS: readonly AssertionOperator[] = [
  "contains",
  "not_contains",
  "matches_regex",
];

/** Return the operators valid for a given assertion source. */
export function getOperatorsForSource(
  source: ChainAssertion["source"],
): AssertionOperator[] {
  if (source === "status") {
    // Status is always numeric — filter out string/regex operators
    return ALL_ASSERTION_OPERATORS.filter(
      (op) => !STRING_ONLY_OPERATORS.includes(op),
    );
  }
  if (source === "schema") {
    // Schema validation is a boolean outcome — "exists" reads as "matches
    // schema", "not_exists" as "doesn't match schema". No expected value.
    return ["exists", "not_exists"];
  }
  return ALL_ASSERTION_OPERATORS;
}

// ── Relay reports ─────────────────────────────────────────────────────────────

/** Most assertions evaluated for one response; the rest are reported as skipped. */
export const MAX_ASSERTIONS_EVALUATED = 50;
/** Schema assertions compile a user schema, so only a few run per response. */
export const MAX_SCHEMA_ASSERTIONS_EVALUATED = 5;
/** Longest `expected`/`actual` text kept in a report. */
export const ASSERTION_TEXT_MAX_CHARS = 200;
const SCHEMA_TOO_LARGE_CHARS = 50_000;
const NOT_EVALUATED = "not evaluated";

export type AssertionReportEntry = {
  id: string;
  name: string;
  passed: boolean;
  expected: string | null;
  actual: string | null;
  /** Set when the assertion could not be evaluated (not a plain mismatch). */
  error?: string;
};

export type AssertionReport = {
  /** Same shape the response panel stores per tab. */
  results: AssertionResult[];
  entries: AssertionReportEntry[];
  /** Enabled assertions beyond the evaluation caps. */
  skipped: number;
};

const clip = (text: string | null): string | null =>
  text !== null && text.length > ASSERTION_TEXT_MAX_CHARS
    ? `${text.slice(0, ASSERTION_TEXT_MAX_CHARS)}…`
    : text;

/** A short label for an assertion, e.g. `jsonpath $.id exists`. */
export function describeAssertion(assertion: ChainAssertion): string {
  return [assertion.source, assertion.sourcePath, assertion.operator]
    .filter(Boolean)
    .join(" ");
}

async function evaluateOne(
  assertion: ChainAssertion,
  response: ResponseData,
): Promise<{ passed: boolean; actual: string | null; error?: string }> {
  try {
    if (assertion.source !== "schema") {
      return evaluateAssertion(assertion, response);
    }
    if ((assertion.schema ?? "").length > SCHEMA_TOO_LARGE_CHARS) {
      return { passed: false, actual: null, error: "schema is too large" };
    }
    const unsafe = findUnsafeSchemaFeature(assertion.schema ?? "{}");
    if (unsafe) return { passed: false, actual: null, error: unsafe };
    return await evaluateSchemaAssertion(assertion, response);
  } catch (error) {
    return {
      passed: false,
      actual: null,
      error: error instanceof Error ? error.message : "evaluation failed",
    };
  }
}

/**
 * Evaluates a request's enabled assertions for a report. A failing or throwing
 * assertion becomes an entry, never an exception; counts and text are capped.
 */
export async function evaluateAssertionsForReport(
  assertions: readonly ChainAssertion[],
  response: ResponseData,
): Promise<AssertionReport> {
  const enabled = assertions.filter((assertion) => assertion.enabled);
  const entries: AssertionReportEntry[] = [];
  let schemaCount = 0;
  for (const assertion of enabled.slice(0, MAX_ASSERTIONS_EVALUATED)) {
    const isSchema = assertion.source === "schema";
    schemaCount += isSchema ? 1 : 0;
    const overSchemaCap =
      isSchema && schemaCount > MAX_SCHEMA_ASSERTIONS_EVALUATED;
    const outcome = overSchemaCap
      ? { passed: false, actual: null, error: NOT_EVALUATED }
      : await evaluateOne(assertion, response);
    entries.push({
      id: assertion.id,
      name: describeAssertion(assertion),
      passed: outcome.passed,
      expected: clip(assertion.expectedValue ?? null),
      actual: clip(outcome.actual),
      ...(outcome.error ? { error: outcome.error } : {}),
    });
  }
  return {
    results: entries.map(({ id, passed, actual }) => ({
      assertionId: id,
      passed,
      actual,
    })),
    entries,
    skipped: Math.max(0, enabled.length - MAX_ASSERTIONS_EVALUATED),
  };
}
