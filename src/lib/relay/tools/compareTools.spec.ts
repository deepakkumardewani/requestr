import { describe, expect, it } from "vitest";
import { DEFAULT_REDACT_CONTEXT } from "../redact";
import { createFakeWriteContext } from "../testing/changeLogTestKit";
import { compareTools } from "./compareTools";
import { createRegistry, executeTool } from "./registry";

const registry = createRegistry(compareTools);

const SECRET = "tok_live_9f8e7d6c5b4a39281706";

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

const row = (key: string, value: string, enabled = true) => ({ id: `${key}-${value}`, key, value, enabled });

const entry = (requestId: string, timestamp: number, over: object = {}) => ({
  id: `e${timestamp}`,
  method: "GET",
  url: "https://api.test/orders",
  status: 200,
  duration: 100,
  size: 1,
  timestamp,
  request: { type: "http", requestId },
  response: null,
  ...over,
});

function setup(seed: object = {}) {
  const fake = createFakeWriteContext({
    collections: [{ id: "c1", name: "Orders", createdAt: 1, updatedAt: 1 }],
    requests: [request("a"), request("b")],
    ...seed,
  } as never);
  const run = (name: string, input: unknown) =>
    executeTool(registry, name, input, { store: fake.store, redact: DEFAULT_REDACT_CONTEXT, write: fake.write });
  const data = (out: Awaited<ReturnType<typeof run>>) => (out as { data: Record<string, unknown> }).data;
  return { ...fake, run, data };
}

type Diff = { field: string; a: string | null; b: string | null };

describe("compare_requests", () => {
  it("[success] lists only what differs across method, url, headers, params, body and auth", async () => {
    const { run, data } = setup({
      requests: [
        request("a", {
          headers: [row("Accept", "text/plain"), row("X-Only-A", "1"), row("X-Off", "1", false)],
          params: [row("page", "1")],
          body: { type: "json", content: '{"a":1}' },
          auth: { type: "basic", username: "bob", password: "hunter2hunter2" },
        }),
        request("b", {
          method: "POST",
          url: "https://staging.test/orders",
          headers: [row("accept", "application/json")],
          params: [row("page", "2")],
          body: { type: "text", content: "plain" },
          auth: { type: "bearer", token: SECRET },
        }),
      ],
    });
    const out = await run("compare_requests", { a: "a", b: "b" });
    expect(out.ok).toBe(true);
    const result = data(out) as { a: string; b: string; identical: boolean; differences: Diff[]; truncated: boolean };
    expect(result).toMatchObject({ a: "Req a", b: "Req b", identical: false, truncated: false });
    const byField = Object.fromEntries(result.differences.map((d) => [d.field, d]));
    expect(byField.method).toEqual({ field: "method", a: "GET", b: "POST" });
    expect(byField.url).toMatchObject({ a: "https://api.test/orders", b: "https://staging.test/orders" });
    expect(byField["header accept"]).toEqual({ field: "header accept", a: "text/plain", b: "application/json" });
    expect(byField["header x-only-a"]).toEqual({ field: "header x-only-a", a: "1", b: null });
    expect(byField).not.toHaveProperty("header x-off");
    expect(byField["param page"]).toEqual({ field: "param page", a: "1", b: "2" });
    expect(byField["body type"]).toEqual({ field: "body type", a: "json", b: "text" });
    // The body is pretty-printed JSON when it parses, so compare on the content.
    expect(byField.body.a).toMatch(/"a": 1/);
    expect(byField.body.b).toBe("plain");
    expect(byField.auth.a).toMatch(/^basic bob:/);
    expect(byField.auth.b).toBe("bearer [redacted]");
  });

  it("[success] never shows a secret from a header, url, body or auth", async () => {
    const { run } = setup({
      requests: [
        request("a", {
          headers: [row("Authorization", `Bearer ${SECRET}`)],
          url: `https://api.test/orders?api_key=${SECRET}`,
          auth: { type: "api-key", key: "X-Key", value: SECRET, addTo: "header" },
        }),
        request("b"),
      ],
    });
    const out = await run("compare_requests", { a: "a", b: "b" });
    expect(out.ok).toBe(true);
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });

  it("[success] reports identical requests without a difference list", async () => {
    const { run, data } = setup();
    expect(data(await run("compare_requests", { a: "a", b: "b" }))).toEqual({
      a: "Req a",
      b: "Req b",
      identical: true,
    });
  });

  it("[success] caps the list at 60 differences and says it was truncated", async () => {
    const many = (suffix: string) => Array.from({ length: 70 }, (_, n) => row(`h${n}`, suffix));
    const { run, data } = setup({ requests: [request("a", { headers: many("x") }), request("b", { headers: many("y") })] });
    const result = data(await run("compare_requests", { a: "a", b: "b" })) as { differences: Diff[]; truncated: boolean };
    expect(result.differences).toHaveLength(60);
    expect(result.truncated).toBe(true);
  });

  it("[success] clips a very long value", async () => {
    const { run, data } = setup({ requests: [request("a", { body: { type: "text", content: "z".repeat(500) } }), request("b")] });
    const result = data(await run("compare_requests", { a: "a", b: "b" })) as { differences: Diff[] };
    const body = result.differences.find((d) => d.field === "body")!;
    expect(body.a!.length).toBeLessThan(500);
    expect(body.a!.endsWith("…")).toBe(true);
  });

  it("[invalid] refuses to compare a request with itself", async () => {
    const { run } = setup();
    const out = (await run("compare_requests", { a: "a", b: "a" })) as { error: string };
    expect(out.error).toBe("a and b are the same request: give two different ids");
  });

  it("[invalid] reports an unknown request on either side", async () => {
    const { run } = setup();
    expect((await run("compare_requests", { a: "a", b: "nope" })).ok).toBe(false);
    expect((await run("compare_requests", { a: "nope", b: "b" })).ok).toBe(false);
  });
});

describe("get_endpoint_health", () => {
  const sends = (statuses: number[], durations: number[] = []) =>
    statuses.map((status, n) => entry("a", n + 1, { status, duration: durations[n] ?? 100 }));

  it("[success] reports success rate, percentiles and the last status once enough sends exist", async () => {
    const { run, data } = setup({ history: sends([200, 200, 200, 500, 200], [10, 20, 30, 40, 50]) });
    const out = await run("get_endpoint_health", { requestId: "a" });
    expect(out.ok).toBe(true);
    expect(data(out)).toMatchObject({
      requestId: "a",
      enoughData: true,
      entryCount: 5,
      successRatePercent: 80,
      errorRatePercent: 20,
      lastStatus: 200,
    });
    const { p50Ms, p95Ms } = data(out) as { p50Ms: number; p95Ms: number };
    expect(p50Ms).toBeGreaterThanOrEqual(10);
    expect(p95Ms).toBeGreaterThanOrEqual(p50Ms);
    expect(p95Ms).toBeLessThanOrEqual(50);
  });

  it("[success] only counts the sends of the requested endpoint", async () => {
    const { run, data } = setup({ history: [...sends([200, 200, 200, 200, 200]), entry("b", 99, { status: 500 })] });
    const result = data(await run("get_endpoint_health", { requestId: "a" })) as { entryCount: number; successRatePercent: number };
    expect(result.entryCount).toBe(5);
    expect(result.successRatePercent).toBe(100);
  });

  it("[success] says there is not enough data below five stored sends, with singular and plural wording", async () => {
    const one = setup({ history: sends([200]) });
    expect(one.data(await one.run("get_endpoint_health", { requestId: "a" }))).toEqual({
      requestId: "a",
      enoughData: false,
      entryCount: 1,
      message: "not enough data: 1 stored send, at least 5 are needed",
    });
    const four = setup({ history: sends([200, 200, 200, 200]) });
    expect((four.data(await four.run("get_endpoint_health", { requestId: "a" })) as { message: string }).message).toBe(
      "not enough data: 4 stored sends, at least 5 are needed",
    );
    const none = setup();
    expect((none.data(await none.run("get_endpoint_health", { requestId: "a" })) as { message: string }).message).toBe(
      "not enough data: 0 stored sends, at least 5 are needed",
    );
  });

  it("[success] reports a rising latency trend as degrading", async () => {
    const durations = Array.from({ length: 20 }, (_, n) => 100 + n * 100);
    const { run, data } = setup({ history: sends(Array(20).fill(200), durations) });
    const { latencyTrend } = data(await run("get_endpoint_health", { requestId: "a" })) as { latencyTrend: string | null };
    expect(latencyTrend).toBe("degrading");
  });

  it("[invalid] reports an unknown request", async () => {
    const { run } = setup();
    expect((await run("get_endpoint_health", { requestId: "nope" })).ok).toBe(false);
  });
});
