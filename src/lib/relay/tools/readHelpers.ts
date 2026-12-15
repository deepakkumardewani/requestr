import { toRunListItem } from "@/lib/chainRunHistory";
import { generateCode } from "@/lib/codeGenerators";
import { requestModelToHttpTab } from "@/lib/requestModelToTab";
import {
  findUnsafeSchemaFeature,
  inferSchema,
  validateSchema,
} from "@/lib/schemaValidator";
import { extractVariableNames } from "@/lib/variableResolver";
import { useChainRunStore } from "@/stores/useChainRunStore";
import type { AuthConfig, EnvironmentModel, RequestModel } from "@/types";
import {
  REDACTED,
  redactBody,
  redactHeaders,
  redactSecretLiteral,
  redactUrl,
  redactValue,
} from "../redact";
import type { StoreAccess } from "../storeAccess";
import { chainNotFound, requestNotFound } from "./notFound";
import type { ToolImpl, ToolOutcome } from "./registry";
import {
  CHAIN_RUN_HISTORY_LIMIT_DEFAULT,
  SCHEMA_TEXT_MAX_CHARS,
} from "./schemas";
import { UNTRUSTED_NOTICE } from "./workspaceRead";

/**
 * Read-only helpers: generated code, variable resolution, response schema
 * checks and chain run history. None of them sends a request or fetches a URL.
 */

const fail = (error: string): ToolOutcome => ({ ok: false, error });
const ok = (data: unknown): ToolOutcome => ({ ok: true, data });

/** Most variable names one answer lists, so a huge text cannot flood the model. */
const VARIABLES_MAX = 100;
/** Most schema errors returned for one response. */
const SCHEMA_ERRORS_MAX = 20;
/** Longest response body the schema check will parse. */
const RESPONSE_BODY_MAX_CHARS = 1_000_000;
const SCHEMA_ERROR_TEXT_MAX_CHARS = 200;

/* ------------------------------- generate_code ------------------------------ */

function redactAuth(auth: AuthConfig): AuthConfig {
  switch (auth.type) {
    case "bearer":
      return { ...auth, token: redactSecretLiteral(auth.token) };
    case "basic":
      return { ...auth, password: redactSecretLiteral(auth.password) };
    case "api-key":
      return { ...auth, value: redactSecretLiteral(auth.value) };
    default:
      return auth;
  }
}

/** The request with every literal secret replaced; `{{variables}}` pass through untouched. */
function redactRequest(
  request: RequestModel,
  context: Parameters<typeof redactValue>[1],
): RequestModel {
  return {
    ...request,
    url: redactUrl(request.url, context),
    headers: redactHeaders(request.headers, context),
    params: redactHeaders(request.params, context),
    body: {
      ...request.body,
      content: redactBody(request.body.content, context),
      formData: request.body.formData
        ? redactHeaders(request.body.formData, context)
        : undefined,
    },
    auth: redactAuth(request.auth),
  };
}

const generateCodeTool: ToolImpl<"generate_code"> = {
  name: "generate_code",
  refs: ({ requestId }) => [{ kind: "request", id: requestId }],
  run: ({ requestId, language }, { store, redact }) => {
    const request = store.requests().find((item) => item.id === requestId);
    if (!request) return fail(requestNotFound(store, requestId));
    const tab = requestModelToHttpTab(redactRequest(request, redact));
    return ok({
      name: request.name,
      language,
      code: generateCode(tab, language),
    });
  },
};

/* ----------------------------- resolve_variables ---------------------------- */

const TEXT_OR_REQUEST = "give exactly one of text or requestId";

/** Every field of a request that can hold a `{{variable}}`, joined for scanning. */
function requestText(request: RequestModel): string {
  const { auth, body } = request;
  return [
    request.url,
    ...request.headers.flatMap((row) => [row.key, row.value]),
    ...request.params.flatMap((row) => [row.key, row.value]),
    body.content,
    ...(body.formData ?? []).flatMap((row) => [row.key, row.value]),
    ...Object.values(auth).filter((value) => typeof value === "string"),
  ].join("\n");
}

function otherEnvironmentsDefining(
  name: string,
  environments: readonly EnvironmentModel[],
  activeId: string | null,
): string[] {
  return environments
    .filter((env) => env.id !== activeId)
    .filter((env) => env.variables.some((variable) => variable.key === name))
    .map((env) => env.name);
}

function describeVariable(
  name: string,
  active: EnvironmentModel | undefined,
  store: StoreAccess,
  shareValues: boolean,
  redact: Parameters<typeof redactValue>[1],
) {
  const variable = active?.variables.find((item) => item.key === name);
  const hasValue =
    variable !== undefined && variable.currentValue.trim() !== "";
  if (hasValue) {
    return {
      name,
      resolved: true,
      scope: active?.name,
      isSecret: variable.isSecret,
      ...(shareValues
        ? {
            value: variable.isSecret
              ? REDACTED
              : redactValue(variable.currentValue, redact),
          }
        : {}),
    };
  }
  return {
    name,
    resolved: false,
    reason: variable ? "empty value" : "not defined",
    definedIn: otherEnvironmentsDefining(
      name,
      store.environments(),
      store.activeEnvironmentId(),
    ),
  };
}

const resolveVariables: ToolImpl<"resolve_variables"> = {
  name: "resolve_variables",
  refs: ({ requestId }) =>
    requestId ? [{ kind: "request", id: requestId }] : [],
  validate: ({ text, requestId }) =>
    (text === null) === (requestId === null) ? TEXT_OR_REQUEST : null,
  run: ({ text, requestId }, { store, redact }) => {
    const request = requestId
      ? store.requests().find((item) => item.id === requestId)
      : undefined;
    if (requestId && !request) return fail(requestNotFound(store, requestId));
    const source = request ? requestText(request) : (text ?? "");
    const names = extractVariableNames(source);
    const active = store
      .environments()
      .find((env) => env.id === store.activeEnvironmentId());
    if (names.length === 0) {
      return ok({ variables: [], message: "no {{variables}} found" });
    }
    return ok({
      environment: active?.name ?? null,
      message: active ? undefined : "no environment is active",
      variables: names
        .slice(0, VARIABLES_MAX)
        .map((name) =>
          describeVariable(name, active, store, redact.shareValues, redact),
        ),
      truncated: names.length > VARIABLES_MAX,
    });
  },
};

/* -------------------------- validate_response_schema ------------------------- */

const SCHEMA_OR_INFER = "give exactly one of schema or inferFromResponse true";
const NO_RESPONSE = "this request has no response yet: send it first";
const BODY_NOT_JSON =
  "the latest response body is not JSON, so it has no schema";
const BODY_TOO_LARGE = "the latest response body is too large to check";

function parseJson(body: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(body) };
  } catch {
    return { ok: false };
  }
}

const validateResponseSchema: ToolImpl<"validate_response_schema"> = {
  name: "validate_response_schema",
  refs: ({ requestId }) => [{ kind: "request", id: requestId }],
  validate: ({ schema, inferFromResponse }) =>
    (schema === null) === !inferFromResponse ? SCHEMA_OR_INFER : null,
  run: async ({ requestId, schema }, { store, redact }) => {
    if (!store.requests().some((item) => item.id === requestId)) {
      return fail(requestNotFound(store, requestId));
    }
    const response = store.lastResponseFor(requestId);
    if (!response) return fail(NO_RESPONSE);
    if (response.body.length > RESPONSE_BODY_MAX_CHARS)
      return fail(BODY_TOO_LARGE);
    const data = parseJson(response.body);
    if (!data.ok) return fail(BODY_NOT_JSON);

    const text = schema ?? JSON.stringify(inferSchema(data.value));
    if (text.length > SCHEMA_TEXT_MAX_CHARS)
      return fail("the schema is too long");
    const unsafe = findUnsafeSchemaFeature(text);
    if (unsafe) return fail(unsafe);

    const result = await validateSchema(data.value, text);
    if (result.schemaProblem) {
      return fail(`the schema is not usable: ${result.schemaProblem.detail}`);
    }
    const errors = result.errors.slice(0, SCHEMA_ERRORS_MAX).map((error) => ({
      path: error.path,
      message: redactValue(error.message, redact).slice(
        0,
        SCHEMA_ERROR_TEXT_MAX_CHARS,
      ),
    }));
    return ok({
      requestId,
      valid: result.valid,
      errorCount: result.errors.length,
      errors,
      ...(schema === null ? { inferredSchema: text } : {}),
      untrusted: true,
      notice: UNTRUSTED_NOTICE,
    });
  },
};

/* ---------------------------- get_chain_run_history -------------------------- */

const getChainRunHistory: ToolImpl<"get_chain_run_history"> = {
  name: "get_chain_run_history",
  refs: ({ chainId }) => [{ kind: "chain", id: chainId }],
  run: async ({ chainId, limit, offset }, { store }) => {
    if (!store.chains().some((chain) => chain.id === chainId)) {
      return fail(chainNotFound(store, chainId));
    }
    const runStore = useChainRunStore.getState();
    await runStore.loadRuns(chainId);
    const runs = (useChainRunStore.getState().runs[chainId] ?? []).toSorted(
      (a, b) => b.startedAt - a.startedAt,
    );
    if (runs.length === 0) {
      return ok({
        chainId,
        total: 0,
        runs: [],
        message: "this chain has not run yet",
      });
    }
    const start = offset ?? 0;
    const page = runs.slice(
      start,
      start + (limit ?? CHAIN_RUN_HISTORY_LIMIT_DEFAULT),
    );
    return ok({
      chainId,
      total: runs.length,
      offset: start,
      runs: page.map(toRunListItem),
    });
  },
};

export const readHelperTools = [
  generateCodeTool,
  resolveVariables,
  validateResponseSchema,
  getChainRunHistory,
] as const;
