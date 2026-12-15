import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChainRunStore } from "@/stores/useChainRunStore";
import { DEFAULT_REDACT_CONTEXT, REDACTED, type RedactContext } from "../redact";
import { createFakeWriteContext } from "../testing/changeLogTestKit";
import { readHelperTools } from "./readHelpers";
import { createRegistry, executeTool } from "./registry";

vi.mock("@/lib/idb", () => ({ getDB: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const registry = createRegistry(readHelperTools);

const SECRET_TOKEN = "tok_live_9f8e7d6c5b4a39281706";

const request = (id: string, over: object = {}) => ({
  id,
  collectionId: "c1",
  folderId: null,
  name: `Req ${id}`,
  method: "GET",
  url: "https://api.test/orders",
  params: [],
  headers: [],
  auth: { type: "none" },
  body: { type: "none", content: "" },
  preScript: "",
  postScript: "",
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const response = (body: string, over: object = {}) => ({
  status: 200,
  statusText: "OK",
  headers: { "Content-Type": "application/json" },
  body,
  duration: 10,
  size: body.length,
  url: "https://api.test/orders",
  method: "GET",
  timestamp: 1,
  ...over,
});

const historyEntry = (requestId: string, timestamp: number, over: object = {}) => ({
  id: `e${timestamp}`,
  method: "GET",
  url: "https://api.test/orders",
  status: 200,
  duration: 100,
  size: 1,
  timestamp,
  request: { type: "http", requestId },
  response: response("{}"),
  ...over,
});

const variable = (key: string, value: string, isSecret = false) => ({
  id: `v-${key}`,
  key,
  initialValue: value,
  currentValue: value,
  isSecret,
});

const environment = (id: string, name: string, variables: object[]) => ({
  id,
  name,
  variables,
  createdAt: 1,
  updatedAt: 1,
});

function setup(seed: object = {}, redact: RedactContext = DEFAULT_REDACT_CONTEXT) {
  const fake = createFakeWriteContext({
    collections: [{ id: "c1", name: "Orders", createdAt: 1, updatedAt: 1 }],
    requests: [request("r1"), request("r2")],
    chains: [{ id: "ch1", name: "Flow", scope: "standalone", nodeIds: [], edges: [], blocks: [] }],
    ...seed,
  } as never);
  const run = (name: string, input: unknown) =>
    executeTool(registry, name, input, { store: fake.store, redact, write: fake.write });
  const data = (out: Awaited<ReturnType<typeof run>>) =>
    (out as { data: Record<string, unknown> }).data;
  return { ...fake, run, data };
}

beforeEach(() => {
  useChainRunStore.setState({ runs: {}, pendingDeletes: {} });
});

describe("generate_code", () => {
  const secretRequest = request("r1", {
    method: "POST",
    url: "https://api.test/orders?api_key=abcdef123456789",
    headers: [
      { id: "h1", key: "Authorization", value: `Bearer ${SECRET_TOKEN}`, enabled: true },
      { id: "h2", key: "X-Env", value: "{{stage}}", enabled: true },
    ],
    auth: { type: "bearer", token: SECRET_TOKEN },
    body: { type: "json", content: '{"a":1}' },
  });

  it("[success] returns a snippet for the request with every secret redacted", async () => {
    const { run, data } = setup({ requests: [secretRequest] });
    const out = await run("generate_code", { requestId: "r1", language: "python" });
    expect(out.ok).toBe(true);
    const { name, language, code } = data(out) as { name: string; language: string; code: string };
    expect(name).toBe("Req r1");
    expect(language).toBe("python");
    expect(code).toContain("https://api.test/orders");
    expect(code).toContain("{{stage}}");
    expect(code).not.toContain(SECRET_TOKEN);
    expect(code).not.toContain("abcdef123456789");
  });

  it("[success] produces a different snippet for each language", async () => {
    const { run, data } = setup({ requests: [secretRequest] });
    const codeIn = async (language: string) =>
      (data(await run("generate_code", { requestId: "r1", language })) as { code: string }).code;
    const [curl, fetchCode] = [await codeIn("curl"), await codeIn("fetch")];
    expect(curl).toContain("curl");
    expect(fetchCode).toContain("fetch(");
  });

  it("[success] keeps a variable reference in auth and redacts a literal form-data password", async () => {
    const { run, data } = setup({
      requests: [
        request("r1", {
          method: "POST",
          auth: { type: "bearer", token: "Bearer {{tok}}" },
          body: {
            type: "form-data",
            content: "",
            formData: [
              { id: "f1", key: "password", value: "hunter2", enabled: true },
              { id: "f2", key: "password", value: "{{pw}}", enabled: true },
              { id: "f3", key: "name", value: "rex", enabled: true },
            ],
          },
        }),
        request("r2", {
          auth: { type: "api-key", key: "X-Key", value: "{{apiKey}}", addTo: "header" },
        }),
      ],
    });
    const code1 = (data(await run("generate_code", { requestId: "r1", language: "curl" })) as { code: string }).code;
    expect(code1).toContain("{{tok}}");
    expect(code1).toContain("{{pw}}");
    expect(code1).toContain("rex");
    expect(code1).not.toContain("hunter2");
    const code2 = (data(await run("generate_code", { requestId: "r2", language: "curl" })) as { code: string }).code;
    expect(code2).toContain("{{apiKey}}");
  });

  it("[success] redacts basic and api-key credentials and form-data values", async () => {
    const { run, data } = setup({
      requests: [
        request("r1", {
          method: "POST",
          auth: { type: "basic", username: "bob", password: "hunter2hunter2" },
          body: { type: "form-data", content: "", formData: [{ id: "f", key: "token", value: SECRET_TOKEN, enabled: true }] },
        }),
        request("r2", { auth: { type: "api-key", key: "X-Key", value: SECRET_TOKEN, addTo: "header" } }),
      ],
    });
    for (const requestId of ["r1", "r2"]) {
      const out = await run("generate_code", { requestId, language: "curl" });
      expect(out.ok).toBe(true);
      const { code } = data(out) as { code: string };
      expect(code).not.toContain(SECRET_TOKEN);
      expect(code).not.toContain("hunter2hunter2");
    }
  });

  it("[invalid] reports an unknown request", async () => {
    const { run } = setup();
    const out = await run("generate_code", { requestId: "nope", language: "curl" });
    expect(out.ok).toBe(false);
  });

  it("[invalid] rejects a language outside the supported list", async () => {
    const { run } = setup();
    const out = (await run("generate_code", { requestId: "r1", language: "cobol" })) as { error: string };
    expect(out.error).toMatch(/^invalid input/);
  });
});

describe("resolve_variables", () => {
  const envs = [
    environment("e1", "Dev", [
      variable("baseUrl", "https://dev.test"),
      variable("apiKey", "s3cr3t-value", true),
      variable("blank", ""),
    ]),
    environment("e2", "Prod", [variable("region", "eu"), variable("blank", "x")]),
  ];

  it("[success] splits a text's variables into resolved and missing, naming other environments", async () => {
    const { run, data } = setup({ environments: envs, activeEnvironmentId: "e1" });
    const out = await run("resolve_variables", {
      text: "{{baseUrl}}/x/{{region}}/{{apiKey}}/{{ghost}}/{{blank}}",
      requestId: null,
    });
    expect(out.ok).toBe(true);
    const result = data(out) as { environment: string; variables: Record<string, unknown>[]; truncated: boolean };
    const byName = Object.fromEntries(result.variables.map((v) => [v.name as string, v]));
    expect(result.environment).toBe("Dev");
    expect(result.truncated).toBe(false);
    expect(byName.baseUrl).toMatchObject({ resolved: true, scope: "Dev", isSecret: false });
    expect(byName.apiKey).toMatchObject({ resolved: true, isSecret: true });
    expect(byName.region).toEqual({ name: "region", resolved: false, reason: "not defined", definedIn: ["Prod"] });
    expect(byName.ghost).toMatchObject({ resolved: false, reason: "not defined", definedIn: [] });
    expect(byName.blank).toMatchObject({ resolved: false, reason: "empty value", definedIn: ["Prod"] });
  });

  it("[success] never returns a value unless the user allows sharing, and never a secret one", async () => {
    const hidden = setup({ environments: envs, activeEnvironmentId: "e1" });
    const text = "{{baseUrl}} {{apiKey}}";
    const noValues = hidden.data(await hidden.run("resolve_variables", { text, requestId: null })) as {
      variables: object[];
    };
    expect(JSON.stringify(noValues)).not.toContain("https://dev.test");
    expect(JSON.stringify(noValues)).not.toContain("s3cr3t-value");

    const shared = setup(
      { environments: envs, activeEnvironmentId: "e1" },
      { ...DEFAULT_REDACT_CONTEXT, shareValues: true },
    );
    const withValues = shared.data(await shared.run("resolve_variables", { text, requestId: null })) as {
      variables: { name: string; value?: string }[];
    };
    const values = Object.fromEntries(withValues.variables.map((v) => [v.name, v.value]));
    expect(values.baseUrl).toBe("https://dev.test");
    expect(values.apiKey).toBe(REDACTED);
    expect(JSON.stringify(withValues)).not.toContain("s3cr3t-value");
  });

  it("[success] scans every field of a saved request", async () => {
    const saved = request("r1", {
      url: "{{host}}/v1",
      headers: [{ id: "h", key: "X-{{hk}}", value: "{{hv}}", enabled: true }],
      params: [{ id: "p", key: "q", value: "{{pv}}", enabled: true }],
      auth: { type: "bearer", token: "{{tok}}" },
      body: { type: "json", content: '{"a":"{{bv}}"}', formData: [{ id: "f", key: "k", value: "{{fv}}", enabled: true }] },
    });
    const { run, data } = setup({ requests: [saved], environments: envs, activeEnvironmentId: "e1" });
    const out = await run("resolve_variables", { text: null, requestId: "r1" });
    const names = (data(out) as { variables: { name: string }[] }).variables.map((v) => v.name).sort();
    expect(names).toEqual(["bv", "fv", "hk", "host", "hv", "pv", "tok"]);
  });

  it("[success] says so when the text has no variables or no environment is active", async () => {
    const { run, data } = setup({ environments: envs, activeEnvironmentId: null });
    expect(data(await run("resolve_variables", { text: "plain", requestId: null }))).toEqual({
      variables: [],
      message: "no {{variables}} found",
    });
    const noEnv = data(await run("resolve_variables", { text: "{{region}}", requestId: null })) as {
      environment: unknown;
      message: string;
      variables: { definedIn: string[] }[];
    };
    expect(noEnv.environment).toBeNull();
    expect(noEnv.message).toBe("no environment is active");
    expect(noEnv.variables[0].definedIn).toEqual(["Prod"]);
  });

  it("[success] caps the list at 100 names and flags it truncated", async () => {
    const text = Array.from({ length: 105 }, (_, i) => `{{v${i}}}`).join(" ");
    const { run, data } = setup();
    const result = data(await run("resolve_variables", { text, requestId: null })) as {
      variables: unknown[];
      truncated: boolean;
    };
    expect(result.variables).toHaveLength(100);
    expect(result.truncated).toBe(true);
  });

  it("[invalid] needs exactly one of text or requestId", async () => {
    const { run } = setup();
    const both = (await run("resolve_variables", { text: "{{a}}", requestId: "r1" })) as { error: string };
    const neither = (await run("resolve_variables", { text: null, requestId: null })) as { error: string };
    expect(both.error).toBe("give exactly one of text or requestId");
    expect(neither.error).toBe("give exactly one of text or requestId");
  });

  it("[invalid] reports an unknown request", async () => {
    const { run } = setup();
    expect((await run("resolve_variables", { text: null, requestId: "nope" })).ok).toBe(false);
  });
});

describe("validate_response_schema", () => {
  const schema = JSON.stringify({
    type: "object",
    required: ["id", "name"],
    properties: { id: { type: "number" }, name: { type: "string" } },
  });
  type Outcome = { ok: boolean; error?: string; data?: Record<string, unknown> };
  const validateTool = readHelperTools.find((tool) => tool.name === "validate_response_schema")!;

  /**
   * Runs the tool body directly so the check logic is tested on its own; the
   * input-contract guard (`validate`) is covered separately below.
   */
  function withResponse(body: string | null, seed: object = {}) {
    const fake = setup({
      tabs: [{ tabId: "t1", requestId: "r1", type: "http" }],
      responses: body === null ? {} : { t1: response(body) },
      ...seed,
    });
    const check = (input: { requestId?: string; schema: string | null; inferFromResponse?: boolean }) =>
      validateTool.run(
        { requestId: "r1", inferFromResponse: input.schema === null, ...input } as never,
        { store: fake.store, redact: DEFAULT_REDACT_CONTEXT, write: fake.write },
      ) as Promise<Outcome>;
    return { ...fake, check };
  }

  it("[success] a matching body is valid", async () => {
    const { check } = withResponse('{"id":1,"name":"a"}');
    const out = await check({ schema });
    expect(out.ok).toBe(true);
    expect(out.data).toMatchObject({ requestId: "r1", valid: true, errorCount: 0, errors: [], untrusted: true });
    expect(out.data).not.toHaveProperty("inferredSchema");
  });

  it("[success] a violating body lists each error with its path", async () => {
    const { check } = withResponse('{"id":"one"}');
    const out = await check({ schema });
    const result = out.data as { valid: boolean; errorCount: number; errors: { path: string; message: string }[] };
    expect(result.valid).toBe(false);
    expect(result.errorCount).toBe(2);
    expect(result.errors.map((e) => e.path).sort()).toEqual(["$.id", "$.name"]);
  });

  it("[success] infers a schema from the response, which that response satisfies", async () => {
    const { check } = withResponse('{"id":1,"name":"a"}');
    const out = await check({ schema: null });
    const result = out.data as { valid: boolean; inferredSchema: string };
    expect(result.valid).toBe(true);
    expect(JSON.parse(result.inferredSchema)).toMatchObject({ type: "object" });
  });

  it("[success] falls back to the newest stored response when no tab holds one", async () => {
    const { check } = withResponse(null, {
      history: [historyEntry("r1", 5, { response: response('{"id":1,"name":"a"}') })],
    });
    const out = await check({ schema });
    expect((out.data as { valid: boolean }).valid).toBe(true);
  });

  it("[success] caps the error list at 20 while counting them all", async () => {
    const { check } = withResponse(JSON.stringify(Array.from({ length: 30 }, () => "x")));
    const out = await check({ schema: JSON.stringify({ type: "array", items: { type: "number" } }) });
    const result = out.data as { errorCount: number; errors: unknown[] };
    expect(result.errorCount).toBe(30);
    expect(result.errors).toHaveLength(20);
  });

  it("[invalid] reports an unknown request", async () => {
    const { check } = withResponse("{}");
    expect((await check({ requestId: "nope", schema })).ok).toBe(false);
  });

  it("[invalid] asks to send the request when it has no response", async () => {
    const { check } = withResponse(null);
    expect((await check({ schema })).error).toBe("this request has no response yet: send it first");
  });

  it("[invalid] refuses a body that is not JSON", async () => {
    const { check } = withResponse("<html></html>");
    expect((await check({ schema })).error).toBe("the latest response body is not JSON, so it has no schema");
  });

  it("[invalid] refuses a body over the size limit", async () => {
    const { check } = withResponse(`"${"a".repeat(1_000_001)}"`);
    expect((await check({ schema })).error).toBe("the latest response body is too large to check");
  });

  it("[invalid] refuses a remote $ref, a too-long schema and an unusable schema", async () => {
    const { check } = withResponse("{}");
    expect((await check({ schema: JSON.stringify({ $ref: "https://evil.test/schema.json" }) })).ok).toBe(false);
    expect((await check({ schema: "x".repeat(20_001) })).error).toBe("the schema is too long");
    const broken = await check({ schema: JSON.stringify({ type: "no-such-type" }) });
    expect(broken.ok).toBe(false);
    expect(broken.error).toMatch(/^the schema is not usable: /);
  });

  const throughRegistry = (input: object) => {
    const { run } = withResponse('{"id":1,"name":"a"}');
    return run("validate_response_schema", { requestId: "r1", ...input });
  };

  it("[success] accepts a schema with inferFromResponse false", async () => {
    expect((await throughRegistry({ schema, inferFromResponse: false })).ok).toBe(true);
  });

  it("[success] accepts inferFromResponse true with no schema", async () => {
    expect((await throughRegistry({ schema: null, inferFromResponse: true })).ok).toBe(true);
  });

  it("[invalid] rejects a schema together with inferFromResponse true", async () => {
    const out = await throughRegistry({ schema, inferFromResponse: true });
    expect(out.ok).toBe(false);
  });

  it("[invalid] rejects neither a schema nor inferFromResponse", async () => {
    const out = await throughRegistry({ schema: null, inferFromResponse: false });
    expect(out.ok).toBe(false);
  });
});

describe("get_chain_run_history", () => {
  const runSummary = (id: string, startedAt: number, over: object = {}) => ({
    id,
    chainId: "ch1",
    status: "success",
    trigger: "manual",
    startedAt,
    finishedAt: startedAt + 500,
    counts: { passed: 1, failed: 0 },
    steps: [{}, {}],
    ...over,
  });
  const seedRuns = (runs: object[]) => useChainRunStore.setState({ runs: { ch1: runs as never } });

  it("[success] lists runs newest first with duration and step count", async () => {
    seedRuns([runSummary("a", 100), runSummary("b", 300, { finishedAt: undefined }), runSummary("c", 200)]);
    const { run, data } = setup();
    const out = await run("get_chain_run_history", { chainId: "ch1", limit: null, offset: null });
    expect(out.ok).toBe(true);
    const result = data(out) as { total: number; offset: number; runs: { runId: string; durationMs: number | null; stepCount: number }[] };
    expect(result.total).toBe(3);
    expect(result.offset).toBe(0);
    expect(result.runs.map((r) => r.runId)).toEqual(["b", "c", "a"]);
    expect(result.runs.map((r) => r.durationMs)).toEqual([null, 500, 500]);
    expect(result.runs[0].stepCount).toBe(2);
  });

  it("[success] pages by limit and offset", async () => {
    seedRuns([1, 2, 3, 4, 5].map((n) => runSummary(`r${n}`, n * 100)));
    const { run, data } = setup();
    const out = await run("get_chain_run_history", { chainId: "ch1", limit: 2, offset: 1 });
    const result = data(out) as { total: number; offset: number; runs: { runId: string }[] };
    expect(result.runs.map((r) => r.runId)).toEqual(["r4", "r3"]);
    expect(result.total).toBe(5);
    expect(result.offset).toBe(1);
  });

  it("[success] returns at most 10 runs by default", async () => {
    seedRuns(Array.from({ length: 12 }, (_, n) => runSummary(`r${n}`, n)));
    const { run, data } = setup();
    const out = await run("get_chain_run_history", { chainId: "ch1", limit: null, offset: null });
    expect((data(out) as { runs: unknown[] }).runs).toHaveLength(10);
  });

  it("[success] says so when the chain has never run", async () => {
    const { run, data } = setup();
    const out = await run("get_chain_run_history", { chainId: "ch1", limit: null, offset: null });
    expect(data(out)).toEqual({ chainId: "ch1", total: 0, runs: [], message: "this chain has not run yet" });
  });

  it("[invalid] reports an unknown chain", async () => {
    const { run } = setup();
    expect((await run("get_chain_run_history", { chainId: "nope", limit: null, offset: null })).ok).toBe(false);
  });

  it("[invalid] rejects a limit of zero and a negative offset", async () => {
    const { run } = setup();
    expect((await run("get_chain_run_history", { chainId: "ch1", limit: 0, offset: null })).ok).toBe(false);
    expect((await run("get_chain_run_history", { chainId: "ch1", limit: null, offset: -1 })).ok).toBe(false);
  });
});
