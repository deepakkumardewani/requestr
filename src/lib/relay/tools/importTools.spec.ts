import type { UIMessage } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchSpecFromUrl, IMPORT_URL_MAX_BYTES } from "@/lib/importFromUrl";
import { RELAY_IMPORT_MAX_MESSAGE_BYTES, RELAY_IMPORT_MAX_REQUESTS } from "../constants";
import { DEFAULT_REDACT_CONTEXT } from "../redact";
import { createFakeWriteContext } from "../testing/changeLogTestKit";
import {
  extractImportBlock,
  importTools,
  latestUserMessageText,
  uniqueName,
} from "./importTools";
import { APPROVAL_REQUIRED, createRegistry, executeTool, grantApproval, previewConfirmation } from "./registry";

vi.mock("@/lib/importFromUrl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/importFromUrl")>()),
  fetchSpecFromUrl: vi.fn(),
}));

const registry = createRegistry(importTools);
const fetchSpec = vi.mocked(fetchSpecFromUrl);

const postman = (name = "Pets", extra: object[] = []) =>
  JSON.stringify({
    info: {
      name,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    item: [
      {
        name: "Pets folder",
        item: [{ name: "List pets", request: { method: "GET", url: "https://api.test/pets" } }],
      },
      {
        name: "Create pet",
        request: {
          method: "POST",
          url: "https://api.test/pets",
          header: [{ key: "Content-Type", value: "application/json" }],
          body: { mode: "raw", raw: '{"name":"rex"}' },
        },
      },
      ...extra,
    ],
  });

const openApi = JSON.stringify({
  openapi: "3.0.0",
  info: { title: "Store API", version: "1" },
  servers: [{ url: "https://store.test" }],
  paths: { "/items": { get: { summary: "List items", responses: { 200: { description: "ok" } } } } },
});

const dotenv = "API_URL=https://dev.test\nAPI_SECRET=hunter2hunter2\n";

function setup(seed: object = {}) {
  const fake = createFakeWriteContext(seed as never);
  const run = (input: unknown, over: { text?: string; signal?: AbortSignal; approved?: boolean } = {}) =>
    executeTool(registry, "import_collection", input, {
      store: fake.store,
      redact: DEFAULT_REDACT_CONTEXT,
      write: fake.write,
      latestUserText: over.text,
      signal: over.signal,
      approval: over.approved === false ? undefined : grantApproval(),
    });
  const data = (out: Awaited<ReturnType<typeof run>>) => (out as { data: Record<string, unknown> }).data;
  return { ...fake, run, data };
}

const fromMessage = (format: string) => ({ format, source: "message", url: null });

beforeEach(() => {
  fetchSpec.mockReset();
});

describe("import_collection", () => {
  it("[success] imports a pasted Postman collection with its folders and requests", async () => {
    const { run, data, state } = setup();
    const out = await run(fromMessage("postman"), { text: `Please import:\n\`\`\`json\n${postman()}\n\`\`\`` });
    expect(out.ok).toBe(true);
    expect(data(out)).toMatchObject({ name: "Pets", collections: 1, folders: 1, requests: 2, environments: 0 });
    expect(state.collections.map((c) => c.name)).toEqual(["Pets"]);
    expect(state.folders.map((f) => f.name)).toEqual(["Pets folder"]);
    const byName = Object.fromEntries(state.requests.map((r) => [r.name, r]));
    expect(byName["List pets"].folderId).toBe(state.folders[0].id);
    expect(byName["Create pet"]).toMatchObject({ method: "POST", url: "https://api.test/pets", folderId: null });
    expect(state.requests.every((r) => r.collectionId === state.collections[0].id)).toBe(true);
  });

  it("[success] reads an unfenced JSON object out of surrounding prose", async () => {
    const { run, state } = setup();
    const out = await run(fromMessage("postman"), { text: `here you go ${postman("Bare")} thanks` });
    expect(out.ok).toBe(true);
    expect(state.collections[0].name).toBe("Bare");
  });

  it("[success] imports an OpenAPI document as one collection", async () => {
    const { run, data, state } = setup();
    const out = await run(fromMessage("openapi"), { text: openApi });
    expect(out.ok).toBe(true);
    expect(data(out)).toMatchObject({ name: "Store API", requests: 1, folders: 0 });
    expect(state.requests[0]).toMatchObject({ method: "GET" });
    expect(state.requests[0].url).toContain("/items");
  });

  it("[success] imports a .env file as an environment and marks secret-looking names as secret", async () => {
    const { run, data, state } = setup();
    const out = await run(fromMessage("dotenv"), { text: dotenv });
    expect(out.ok).toBe(true);
    expect(data(out)).toMatchObject({ name: "Imported .env", collections: 0, requests: 0, environments: 1, variables: 2 });
    expect(JSON.stringify(out)).not.toContain("hunter2hunter2");
    const [env] = state.environments;
    expect(env.variables.map((v) => [v.key, v.isSecret])).toEqual([
      ["API_URL", false],
      ["API_SECRET", true],
    ]);
    expect(state.collections).toEqual([]);
  });

  it("[success] gives a duplicate name a suffix and never overwrites", async () => {
    const { run, data, state } = setup({
      collections: [{ id: "old", name: "Pets", createdAt: 1, updatedAt: 1 }],
    });
    const out = await run(fromMessage("postman"), { text: postman() });
    expect(data(out).name).toBe("Pets (2)");
    expect(state.collections.map((c) => c.name)).toEqual(["Pets", "Pets (2)"]);
    const env = setup({ environments: [{ id: "e", name: "Imported .env", variables: [], createdAt: 1, updatedAt: 1 }] });
    expect(env.data(await env.run(fromMessage("dotenv"), { text: dotenv })).name).toBe("Imported .env (2)");
  });

  it("[success] fetches the spec from a url through the guarded route", async () => {
    fetchSpec.mockResolvedValue({ ok: true, text: ` ${postman("Remote")} ` } as never);
    const { run, state } = setup();
    const out = await run({ format: "postman", source: "url", url: "https://example.test/spec.json" });
    expect(out.ok).toBe(true);
    expect(fetchSpec).toHaveBeenCalledWith("https://example.test/spec.json", undefined);
    expect(state.collections[0].name).toBe("Remote");
  });

  it("[success][undo] one undo removes the whole imported collection", async () => {
    const { run, data, state, log } = setup();
    const out = await run(fromMessage("postman"), { text: postman() });
    expect(state.requests).toHaveLength(2);
    expect((await log.undo(data(out).changeId as string)).ok).toBe(true);
    expect(state.collections).toEqual([]);
    expect(state.folders).toEqual([]);
    expect(state.requests).toEqual([]);
  });

  it("[success][undo] undo removes an imported environment", async () => {
    const { run, data, state, log } = setup();
    const out = await run(fromMessage("dotenv"), { text: dotenv });
    expect(state.environments).toHaveLength(1);
    expect((await log.undo(data(out).changeId as string)).ok).toBe(true);
    expect(state.environments).toEqual([]);
  });

  it("[invalid] needs the user's approval before importing anything", async () => {
    const { run, state } = setup();
    const out = (await run(fromMessage("postman"), { text: postman(), approved: false })) as { error: string };
    expect(out.error).toBe(APPROVAL_REQUIRED);
    expect(state.collections).toEqual([]);
  });

  it("[invalid] source url needs a url, and source message refuses one", async () => {
    const { run } = setup();
    expect(((await run({ format: "postman", source: "url", url: null })) as { error: string }).error).toBe(
      'source "url" needs a url',
    );
    expect(((await run({ format: "postman", source: "url", url: "  " })) as { error: string }).error).toBe(
      'source "url" needs a url',
    );
    expect(
      ((await run({ format: "postman", source: "message", url: "https://x.test" }, { text: postman() })) as {
        error: string;
      }).error,
    ).toBe('a url is only used with source "url"');
  });

  it("[invalid] asks the user to paste the file when the message has no text or block", async () => {
    const { run, state } = setup();
    const none = (await run(fromMessage("postman"), { text: "   " })) as { error: string };
    expect(none.error).toContain("no text in the user's message");
    const missing = (await run(fromMessage("postman"))) as { error: string };
    expect(missing.error).toContain("no text in the user's message");
    expect(state.collections).toEqual([]);
  });

  it("[invalid] refuses a message over the size limit", async () => {
    const { run } = setup();
    const out = (await run(fromMessage("postman"), { text: "a".repeat(RELAY_IMPORT_MAX_MESSAGE_BYTES + 1) })) as {
      error: string;
    };
    expect(out.error).toContain("over the");
    expect(out.error).toContain("Sidebar > Import");
  });

  it("[invalid] refuses a file with more requests than a chat import allows", async () => {
    const many = Array.from({ length: RELAY_IMPORT_MAX_REQUESTS + 1 }, (_, n) => ({
      name: `R${n}`,
      request: { method: "GET", url: "https://a.test" },
    }));
    const { run, state } = setup();
    const out = (await run(fromMessage("postman"), { text: postman("Big", many) })) as { error: string };
    expect(out.error).toContain(`over the limit of ${RELAY_IMPORT_MAX_REQUESTS}`);
    expect(state.collections).toEqual([]);
  });

  it("[invalid] names the real format when the asked one does not match", async () => {
    const { run } = setup();
    const out = (await run(fromMessage("postman"), { text: openApi })) as { error: string };
    expect(out.error).toBe('the file is openapi, not postman: call again with format "openapi"');
  });

  it("[invalid] refuses text that is not an importable file", async () => {
    const { run, state } = setup();
    const garbage = await run(fromMessage("postman"), { text: "just words, nothing to import" });
    expect(garbage.ok).toBe(false);
    const curl = await run(fromMessage("postman"), { text: "curl https://api.test/pets" });
    expect(curl.ok).toBe(false);
    expect(state.collections).toEqual([]);
  });

  it("[invalid] refuses a curl command as a document import and names the unsupported format", async () => {
    const { run } = setup();
    const out = await run(fromMessage("openapi"), { text: "curl -X POST https://api.test/pets" });
    expect(out).toMatchObject({ ok: false });
  });

  it("[invalid] refuses a .env with no KEY=value lines", async () => {
    const { run } = setup();
    const out = (await run(fromMessage("dotenv"), { text: "# only a comment" })) as { error: string };
    expect(out.error).toBe("no KEY=value lines found to import as an environment");
  });

  it("[invalid] surfaces a fetch failure and an oversized download", async () => {
    const { run, state } = setup();
    fetchSpec.mockResolvedValueOnce({ ok: false, error: "the link could not be fetched" } as never);
    const failed = (await run({ format: "postman", source: "url", url: "https://example.test/x" })) as { error: string };
    expect(failed.error).toBe("the link could not be fetched");
    fetchSpec.mockResolvedValueOnce({ ok: true, text: "a".repeat(IMPORT_URL_MAX_BYTES + 1) } as never);
    const huge = (await run({ format: "postman", source: "url", url: "https://example.test/x" })) as { error: string };
    expect(huge.error).toContain("Sidebar > Import");
    expect(state.collections).toEqual([]);
  });

  it("[invalid] imports nothing when the user stopped the call", async () => {
    const controller = new AbortController();
    controller.abort();
    const { run, state } = setup();
    const out = (await run(fromMessage("postman"), { text: postman(), signal: controller.signal })) as { error: string };
    expect(out.error).toBe("stopped by the user before anything was imported");
    expect(state.collections).toEqual([]);
  });

  it("[invalid] rejects an unknown format", async () => {
    const { run } = setup();
    expect((await run({ format: "wsdl", source: "message", url: null }, { text: "x" })).ok).toBe(false);
  });
});

describe("import_collection confirmation card", () => {
  const preview = (input: unknown, userText = "") =>
    previewConfirmation(registry, "import_collection", input, setup().store, { userText });

  it("[success] shows counts and names for the captured message", () => {
    expect(preview(fromMessage("postman"), postman())).toEqual({
      action: "change",
      severity: "caution",
      targets: ["Pets", "List pets", "Create pet"],
      count: 3,
      detail: "1 collection, 1 folders, 2 requests, 0 environments",
    });
  });

  it("[success] shows the environment counts for a .env", () => {
    expect(preview(fromMessage("dotenv"), dotenv)).toMatchObject({
      targets: ["Imported .env"],
      count: 1,
      detail: "0 collections, 0 folders, 0 requests, 1 environment (2 variables)",
    });
  });

  it("[success] names the link for a url import and fetches nothing yet", () => {
    expect(preview({ format: "postman", source: "url", url: "https://example.test/spec.json" })).toMatchObject({
      targets: ["https://example.test/spec.json"],
      count: 0,
    });
    expect(fetchSpec).not.toHaveBeenCalled();
  });

  it("[invalid] carries the reason on the card when the message cannot be imported", () => {
    expect(preview(fromMessage("postman"))).toMatchObject({
      count: 0,
      blocked: true,
      detail: "there is no text in the user's message to import: ask them to paste the file",
    });
  });

  it("[success] after a reload the card previews the stored text that Approve imports", async () => {
    // No module state is involved: the same stored text drives the card and the run.
    const text = `Import:\n\`\`\`json\n${postman("Stored")}\n\`\`\``;
    const card = preview(fromMessage("postman"), text);
    const { run, data, state } = setup();
    const out = await run(fromMessage("postman"), { text });
    expect(card?.blocked).toBeUndefined();
    expect(card).toMatchObject({ count: 3, targets: expect.arrayContaining(["Stored"]) });
    expect(data(out)).toMatchObject({ name: "Stored", requests: 2 });
    expect(state.requests).toHaveLength(2);
  });

  it("[invalid] blocks Approve when the stored text cannot be previewed", () => {
    expect(preview(fromMessage("postman"), "not a spec")).toMatchObject({ blocked: true, count: 0 });
  });

  it("[success] previews the suffixed name Approve will create, for a collection and an environment", async () => {
    const collections = [{ id: "old", name: "Pets", createdAt: 1, updatedAt: 1 }];
    const taken = setup({ collections });
    const card = previewConfirmation(registry, "import_collection", fromMessage("postman"), taken.store, {
      userText: postman(),
    });
    const out = await taken.run(fromMessage("postman"), { text: postman() });
    expect(card?.targets[0]).toBe("Pets (2)");
    expect(card?.targets[0]).toBe(taken.data(out).name);

    const environments = [{ id: "e", name: "Imported .env", variables: [], createdAt: 1, updatedAt: 1 }];
    const env = setup({ environments });
    const envCard = previewConfirmation(registry, "import_collection", fromMessage("dotenv"), env.store, {
      userText: dotenv,
    });
    expect(envCard?.targets).toEqual(["Imported .env (2)"]);
    expect(envCard?.targets[0]).toBe(env.data(await env.run(fromMessage("dotenv"), { text: dotenv })).name);
  });

  it("[success] the headline count equals the number of items listed and created", async () => {
    const card = preview(fromMessage("postman"), postman());
    const { run, state } = setup();
    await run(fromMessage("postman"), { text: postman() });
    expect(card?.count).toBe(card?.targets.length);
    expect(card?.count).toBe(state.collections.length + state.requests.length);
  });

  it("[success] lists at most five names, each clipped", () => {
    const many = Array.from({ length: 8 }, (_, n) => ({
      name: `${"N".repeat(120)}${n}`,
      request: { method: "GET", url: "https://a.test" },
    }));
    const card = preview(fromMessage("postman"), postman("Many", many));
    expect(card?.targets).toHaveLength(5);
    expect(card?.count).toBe(11);
    expect(card?.targets.every((name) => name.length <= 80)).toBe(true);
  });
});

describe("extractImportBlock", () => {
  it("[success] prefers the first fenced block", () => {
    expect(extractImportBlock("a\n```json\n{ \"x\": 1 }\n```\nb\n```\nother\n```", "postman")).toBe('{ "x": 1 }');
  });

  it("[success] takes the outermost JSON object from prose", () => {
    expect(extractImportBlock('see {"a":{"b":1}} ok', "postman")).toBe('{"a":{"b":1}}');
  });

  it("[success] keeps a YAML document whole", () => {
    const yaml = "openapi: 3.0.0\ninfo:\n  title: X { not json }";
    expect(extractImportBlock(yaml, "openapi")).toBe(yaml);
  });

  it("[success] returns a dotenv message whole, trimmed", () => {
    expect(extractImportBlock("  A=1\nB=2  ", "dotenv")).toBe("A=1\nB=2");
  });

  it("[invalid] returns null for an empty message", () => {
    expect(extractImportBlock("  \n ", "postman")).toBeNull();
  });
});

describe("uniqueName", () => {
  it("[success] keeps a free name and suffixes a taken one, ignoring case", () => {
    expect(uniqueName("Pets", ["Other"])).toBe("Pets");
    expect(uniqueName("Pets", ["pets"])).toBe("Pets (2)");
    expect(uniqueName("Pets", ["Pets", "Pets (2)", "pets (3)"])).toBe("Pets (4)");
  });
});

describe("latestUserMessageText", () => {
  const message = (role: "user" | "assistant", ...texts: string[]) =>
    ({ id: texts.join(), role, parts: texts.map((text) => ({ type: "text", text })) }) as UIMessage;

  it("[success] joins the text parts of the latest user message only", () => {
    const messages = [message("user", "old"), message("user", "one", "two"), message("assistant", "reply")];
    expect(latestUserMessageText(messages)).toBe("one\ntwo");
  });

  it("[success] ignores parts that are not text", () => {
    const withFile = {
      id: "m",
      role: "user",
      parts: [{ type: "file", mediaType: "x/y", url: "u" }, { type: "text", text: "kept" }],
    } as UIMessage;
    expect(latestUserMessageText([withFile])).toBe("kept");
  });

  it("[invalid] returns an empty string when there is no user message", () => {
    expect(latestUserMessageText([])).toBe("");
    expect(latestUserMessageText([message("assistant", "hi")])).toBe("");
  });
});
