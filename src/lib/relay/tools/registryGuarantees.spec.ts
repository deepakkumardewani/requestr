/** @vitest-environment node */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_REDACT_CONTEXT } from "../redact";
import { createFakeWriteContext } from "../testing/changeLogTestKit";
import { CAPABILITY_CATEGORY_BY_TOOL } from "../capabilities";
import { createRegistry, executeTool, grantApproval, previewConfirmation, relayToolRegistry } from "./registry";
import {
  IMPORT_CANCELLED_ERROR,
  RELAY_TOOL_SCHEMAS,
  USER_DECLINED_ERROR,
  approvalNeeded,
  declinedError,
  isJsonObjectText,
  isRelayToolName,
} from "./schemas";

const ROOT = path.resolve(__dirname, "../../../..");
const LOCALES = ["en", "fr", "ja"] as const;
const NAMESPACES = ["relayDock", "relay"] as const;
/** Operations that remove everything at once; none may exist as a tool. */
const WIPE_ALL = /wipe|purge|reset|clear_all|delete_all|erase|factory/i;
const PERMISSION_MODE = /permission|approval_mode/i;
/** Names that would send or run many requests at once, bypassing the per-turn send cap. */
const BULK_SEND =
  /(run|send|fire|execute|blast|batch|replay)_?(all|every|many|bulk|batch|collection|folder|requests|each)|(all|bulk|batch|many)_?(send|run|fire|execute)|(collection|folder)_?(run|send)/i;

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function readMessages(locale: string, namespace: string): Json {
  const file = path.join(ROOT, "messages", locale, `${namespace}.json`);
  return JSON.parse(readFileSync(file, "utf8")) as Json;
}

function stringValues(node: Json): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(stringValues);
  if (node && typeof node === "object") return Object.values(node).flatMap(stringValues);
  return [];
}

const toolNames = [...relayToolRegistry.keys()];

describe("registry-wide guarantees", () => {
  it("[success] registers a non-empty set of tools that all have schemas", () => {
    expect(toolNames.length).toBeGreaterThan(0);
    expect(toolNames.filter((name) => !isRelayToolName(name))).toEqual([]);
  });

  describe("labels", () => {
    it.each(LOCALES)("[success] every tool has running and done labels in %s", (locale) => {
      const tools = (readMessages(locale, "relayDock") as { tools: Record<string, { running?: unknown; done?: unknown }> })
        .tools;
      const missing = toolNames.filter((name) => {
        const entry = tools[name];
        return typeof entry?.running !== "string" || typeof entry?.done !== "string" || !entry.running || !entry.done;
      });
      expect(missing).toEqual([]);
    });
  });

  describe("deny-list", () => {
    it("[invalid] no tool name or schema key targets the permission mode", () => {
      const offenders = toolNames.filter(
        (name) =>
          PERMISSION_MODE.test(name) ||
          Object.keys(
            (RELAY_TOOL_SCHEMAS[name as keyof typeof RELAY_TOOL_SCHEMAS].inputSchema as unknown as { shape: object }).shape,
          ).some((key) => PERMISSION_MODE.test(key)),
      );
      expect(offenders).toEqual([]);
    });

    it("[invalid] no tool name runs or sends a collection, folder or many requests at once", () => {
      expect(toolNames.filter((name) => BULK_SEND.test(name))).toEqual([]);
    });

    it.each(["run_collection", "send_all_requests", "bulk_send", "send_many", "run_folder", "send_requests", "execute_all"])(
      "[invalid] the bulk-send guard flags %s, so a registered tool of that name would fail it",
      (name) => {
        expect(BULK_SEND.test(name)).toBe(true);
      },
    );

    it.each(["send_request", "run_chain", "bulk_update_requests", "update_request", "create_chain_from_requests"])(
      "[success] the bulk-send guard allows the legitimate tool %s",
      (name) => {
        expect(BULK_SEND.test(name)).toBe(false);
      },
    );

    it("[invalid] only send_request sends a single request, and no tool takes a list of request ids to send", () => {
      const sendLike = toolNames.filter((name) => /^send/.test(name));
      expect(sendLike).toEqual(["send_request"]);
      const shape = (RELAY_TOOL_SCHEMAS.send_request.inputSchema as unknown as { shape: Record<string, unknown> }).shape;
      expect(Object.keys(shape)).toEqual(["requestId"]);
    });

    it("[invalid] no tool name is a wipe-all operation", () => {
      expect(toolNames.filter((name) => WIPE_ALL.test(name))).toEqual([]);
    });

    it("[invalid] set_relay_preferences rejects permissionMode", () => {
      const schema = RELAY_TOOL_SCHEMAS.set_relay_preferences.inputSchema;
      const result = schema.safeParse({
        shareValues: null,
        enabled: null,
        permissionMode: "auto",
      });
      expect(result.success).toBe(false);
    });

    it("[success] set_relay_preferences accepts its own preferences", () => {
      const schema = RELAY_TOOL_SCHEMAS.set_relay_preferences.inputSchema;
      expect(schema.safeParse({ shareValues: true, enabled: null }).success).toBe(true);
    });

    it("[invalid] set_relay_preferences rejects speechEngine", () => {
      const schema = RELAY_TOOL_SCHEMAS.set_relay_preferences.inputSchema;
      expect(schema.safeParse({ shareValues: null, speechEngine: "browser", enabled: null }).success).toBe(false);
    });

    it("[invalid] import_backup takes no input, so it cannot select Replace", () => {
      const schema = RELAY_TOOL_SCHEMAS.import_backup.inputSchema;
      expect(schema.safeParse({}).success).toBe(true);
      expect(schema.safeParse({ mode: "replace" }).success).toBe(false);
      expect(schema.safeParse({ strategy: "replace" }).success).toBe(false);
    });
  });

  describe("capability areas", () => {
    it("[success] every registered tool maps to a capability area", () => {
      const unmapped = toolNames.filter((name) => name !== "ask_user" && !(name in CAPABILITY_CATEGORY_BY_TOOL));
      expect(unmapped).toEqual([]);
    });
  });

  describe("brand and tool-name leakage", () => {
    it.each(LOCALES)("[invalid] no registered tool name appears in a relay i18n value (%s)", (locale) => {
      const values = NAMESPACES.flatMap((ns) => stringValues(readMessages(locale, ns)));
      const leaks = toolNames.filter((name) => {
        const pattern = new RegExp(`\\b${name}\\b`);
        return values.some((value) => pattern.test(value));
      });
      expect(leaks).toEqual([]);
    });
  });

  describe("bulk tools never send", () => {
    const baseRequest = (id: string) => ({
      id,
      collectionId: "c1",
      folderId: null,
      name: `Request ${id}`,
      method: "GET" as const,
      url: "https://api.test/x",
      params: [],
      headers: [],
      auth: { type: "none" as const },
      body: { type: "none" as const, content: "" },
      preScript: "",
      postScript: "",
      createdAt: 1,
      updatedAt: 1,
    });
    const op = { method: "PUT", urlReplace: null, upsertHeaders: null, removeHeaders: null };

    it.each([
      ["ids", (ids: string[]) => ({ ids, op })],
      ["selector", () => ({ selector: { collectionId: "c1", folderId: null, method: null }, op })],
    ])("[success] bulk_update_requests by %s edits requests and sends nothing", async (_label, build) => {
      const requests = Array.from({ length: 12 }, (_, i) => baseRequest(`r${i}`));
      const fake = createFakeWriteContext({
        collections: [{ id: "c1", name: "Orders", createdAt: 1, updatedAt: 1 }],
        requests,
      } as never);
      const network = { send: vi.fn(), runChain: vi.fn() };
      const out = await executeTool(
        relayToolRegistry,
        "bulk_update_requests",
        build(requests.map((r) => r.id)),
        { store: fake.store, redact: DEFAULT_REDACT_CONTEXT, write: fake.write, network, approval: grantApproval() },
      );
      expect(out.ok).toBe(true);
      expect(network.send).not.toHaveBeenCalled();
      expect(network.runChain).not.toHaveBeenCalled();
    });

    it("[invalid] bulk_update_requests has no field that could ask for a send", () => {
      const keys = JSON.stringify(Object.keys(
        (RELAY_TOOL_SCHEMAS.bulk_update_requests.inputSchema as unknown as { shape: object }).shape,
      ));
      expect(keys).not.toMatch(/send|run|fire/i);
    });
  });

  describe("gates and edge outcomes", () => {
    it("[success] a declined import answers cancelled and any other tool answers user declined", () => {
      expect(declinedError("import_backup")).toBe(IMPORT_CANCELLED_ERROR);
      expect(declinedError("delete_folder")).toBe(USER_DECLINED_ERROR);
    });

    it("[invalid] turning Relay off asks first unless the mode is skip", () => {
      expect(approvalNeeded("set_relay_preferences", { enabled: false }, "review")).toBe(true);
      expect(approvalNeeded("set_relay_preferences", { enabled: false }, "skip")).toBe(false);
      expect(approvalNeeded("set_relay_preferences", { enabled: true }, "review")).toBe(false);
    });

    it("[success] blank variables text counts as a JSON object", () => {
      expect(isJsonObjectText("   ")).toBe(true);
      expect(isJsonObjectText('{"id": 1}')).toBe(true);
      expect(isJsonObjectText("[1]")).toBe(false);
    });

    it("[invalid] a non-object input is reported against the input as a whole", async () => {
      const registry = createRegistry([{ name: "import_backup", run: () => ({ ok: true, data: null }) }]);
      const result = await executeTool(registry, "import_backup", "not an object", {
        store: { exists: () => true },
        redact: { secrets: [], variables: [], shareValues: false },
      } as never);
      expect(result).toEqual({ ok: false, error: expect.stringContaining("invalid input: input:") });
    });

    it("[success] a confirm tool without a describe function gets no generic preview", () => {
      const registry = createRegistry([{ name: "export_backup", run: () => ({ ok: true, data: null }) }]);
      const input = { sections: ["collections"], collectionIds: null, environmentIds: null, chainIds: null, includeSecrets: null };
      expect(previewConfirmation(registry, "export_backup", input, {} as never)).toBeNull();
    });
  });
});
