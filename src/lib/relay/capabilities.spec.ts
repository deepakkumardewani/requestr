import { describe, it, expect } from "vitest";
import {
  CAPABILITY_CATEGORIES,
  CATEGORY_SUMMARY,
  CAPABILITY_CATEGORY_BY_TOOL,
  capabilityBadge,
  categoryBadge,
  CORE_TOOLS,
  loadToolsFirstError,
  toolsForTopic,
} from "./capabilities";
import type { RelayPermissionMode } from "./permission";
import { RELAY_PERMISSION_MODES } from "./permission";
import { CAPABILITY_TOPICS, RELAY_TOOL_SCHEMAS, approvalNeeded } from "./tools/schemas";

describe("capabilities: tools by category", () => {
  it("maps as many tools as RELAY_TOOL_SCHEMAS declares", () => {
    expect(Object.keys(CAPABILITY_CATEGORY_BY_TOOL)).toHaveLength(
      Object.keys(RELAY_TOOL_SCHEMAS).length,
    );
  });

  it("every tool in RELAY_TOOL_SCHEMAS is mapped to exactly one category", () => {
    const toolNames = Object.keys(RELAY_TOOL_SCHEMAS);
    const mappedTools = Object.keys(CAPABILITY_CATEGORY_BY_TOOL);
    const mapped = new Set(mappedTools);
    const missing = toolNames.filter((name) => !mapped.has(name));
    const unknown = mappedTools.filter((name) => !toolNames.includes(name));
    expect({ missing, unknown }).toEqual({ missing: [], unknown: [] });
  });

  it("all mapped tools are in one of the eight categories", () => {
    const validCategories = new Set(["read", "write", "run", "organize", "transfer", "settings", "navigation", "backup"]);
    const invalidCategories = Object.values(CAPABILITY_CATEGORY_BY_TOOL).filter(
      (cat) => !validCategories.has(cat),
    );
    expect(invalidCategories).toEqual([]);
  });
});

describe("capabilities: categories", () => {
  it("renders in the expected order with correct ids", () => {
    expect(CAPABILITY_CATEGORIES.map((cat) => cat.id)).toEqual([
      "read",
      "write",
      "run",
      "organize",
      "transfer",
      "settings",
      "navigation",
      "backup",
    ]);
  });

  it("every representative tool sits in its own category", () => {
    for (const category of CAPABILITY_CATEGORIES) {
      expect(category.tools.length).toBeGreaterThan(0);
      for (const tool of category.tools) {
        expect(CAPABILITY_CATEGORY_BY_TOOL[tool]).toBe(category.id);
      }
    }
  });
});

describe("capabilities: area markers", () => {
  it("shows no marker for the read area in every mode", () => {
    const read = CAPABILITY_CATEGORIES[0];
    for (const mode of RELAY_PERMISSION_MODES) {
      expect(categoryBadge(read, mode)).toBe("runs");
    }
  });

  it("marks the areas that change the workspace when approvals are always on", () => {
    const badges = CAPABILITY_CATEGORIES.map((category) =>
      categoryBadge(category, "always-ask"),
    );
    expect(badges).toEqual(["runs", "asks", "asks", "asks", "asks", "asks", "runs", "asks"]);
  });

  it("shows no marker when approvals are skipped, except backups, which always ask", () => {
    for (const category of CAPABILITY_CATEGORIES) {
      const expected = category.id === "backup" ? "asks" : "runs";
      expect(categoryBadge(category, "skip")).toBe(expected);
    }
  });
});

describe("capabilities: i18n keys exist in en, fr, ja", () => {
  // Load messages from relayDock.json
  const fs = require("node:fs");
  const path = require("node:path");

  const MESSAGES_DIR = path.resolve(__dirname, "../../../messages");
  function loadFile(locale: string): Record<string, unknown> {
    return JSON.parse(
      fs.readFileSync(path.join(MESSAGES_DIR, locale, "relayDock.json"), "utf8"),
    ) as Record<string, unknown>;
  }

  function getNestedValue(obj: unknown, keyPath: string): string | null {
    const keys = keyPath.split(".");
    let value: unknown = obj;
    for (const key of keys) {
      if (value === null || typeof value !== "object") return null;
      value = (value as Record<string, unknown>)[key];
    }
    return typeof value === "string" ? value : null;
  }

  const locales = {
    en: loadFile("en"),
    fr: loadFile("fr"),
    ja: loadFile("ja"),
  };

  function buildMessageKeys(): string[] {
    const keys: string[] = [];

    // Category keys
    for (const category of CAPABILITY_CATEGORIES) {
      keys.push(category.titleKey);
      keys.push(category.descriptionKey);
    }

    // Footer and marker keys (under capabilities.*)
    const seeKeys = [
      "capabilities.footer.title",
      "capabilities.footer.attached",
      "capabilities.footer.index",
      "capabilities.footer.valuesOn",
      "capabilities.footer.valuesOff",
      "capabilities.footer.secrets",
      "capabilities.footer.settingsLink",
      "capabilities.marker.asks",
      "capabilities.marker.asksBulk",
      "capabilities.seeEverything",
      "capabilities.changeMode",
      "capabilities.title",
      "capabilities.empty.title",
      "capabilities.empty.description",
    ];

    return [...new Set([...keys, ...seeKeys])];
  }

  const messageKeys = buildMessageKeys();

  it.each(messageKeys)("locale parity for %s", (key) => {
    for (const locale of ["en", "fr", "ja"] as const) {
      const value = getNestedValue(locales[locale], key);
      expect(value, `${locale}.${key}`).toBeTruthy();
    }
  });
});

describe("capabilities: badge computation", () => {
  // Badge derivation from SPEC section 5 approval rules:
  // - read kind: never asks
  // - ui kind: never asks
  // - confirm kind: asks in always-ask and review, runs in skip
  // - navigation tools (open_item, close_tab, close_all_tabs): never ask
  // - auto kind: asks in always-ask, runs in review and skip
  // - bulk_update_requests: asks when > 10 items
  // Strictest badge per area, from the live approval rules.
  const areaBadges: Record<string, Record<RelayPermissionMode, string>> = {
    read: { "always-ask": "runs", review: "runs", skip: "runs" },
    write: { "always-ask": "asks", review: "asksBulk", skip: "runs" },
    run: { "always-ask": "asks", review: "asks", skip: "runs" },
    organize: { "always-ask": "asks", review: "asks", skip: "runs" },
    transfer: { "always-ask": "asks", review: "asks", skip: "runs" },
    settings: { "always-ask": "asks", review: "runs", skip: "runs" },
    navigation: { "always-ask": "runs", review: "runs", skip: "runs" },
    backup: { "always-ask": "asks", review: "asks", skip: "asks" },
  };

  it.each(
    CAPABILITY_CATEGORIES.flatMap((category) =>
      (RELAY_PERMISSION_MODES as readonly RelayPermissionMode[]).map((mode) => [
        category.id,
        mode,
        areaBadges[category.id]?.[mode],
      ]),
    ),
  )("area %s badge in %s mode is %s", (categoryId, mode, expectedBadge) => {
    const category = CAPABILITY_CATEGORIES.find((c) => c.id === categoryId)!;
    expect(categoryBadge(category, mode as RelayPermissionMode)).toBe(expectedBadge);
  });

  it("empty tool list returns runs", () => {
    expect(capabilityBadge([], "always-ask")).toBe("runs");
    expect(capabilityBadge([], "review")).toBe("runs");
    expect(capabilityBadge([], "skip")).toBe("runs");
  });

  it("reduces to strictest badge when tools have different severities", () => {
    // Test case 1: weaker tool then stricter tool
    // (send_request = confirm, get_request = read)
    // In "review" mode: send_request asks, get_request runs → strictest is asks
    const badge1 = capabilityBadge(["send_request", "get_request"], "review");
    expect(badge1).toBe("asks");

    // Test case 2: stricter tool then weaker tool
    // (run_chain = confirm, get_collection = read)
    // In "review" mode: run_chain asks, get_collection runs → strictest is asks
    const badge2 = capabilityBadge(["run_chain", "get_collection"], "review");
    expect(badge2).toBe("asks");

    // Test case 3: bulk tool with single-item tool
    // (bulk_update_requests asks when > 10, update_request = auto)
    // In "review" mode: bulk asks with 11 items, update runs with 1 item
    // Badge logic probes both, so strictest is asksBulk
    const badge3 = capabilityBadge(["bulk_update_requests", "update_request"], "review");
    expect(badge3).toBe("asksBulk");
  });
});

describe("capabilities: badge parity with approvalNeeded", () => {
  // Per RP-206 AC: capabilityBadge equals the live approvalNeeded result.
  // Verify every tool's badge reflects the approval rule correctly.

  it("badge matches approvalNeeded for every tool in every mode", () => {
    const smallInput = { ids: ["probe-0"] };
    const largeInput = { ids: Array.from({ length: 11 }, (_, i) => `probe-${i}`) };

    for (const category of CAPABILITY_CATEGORIES) {
      for (const mode of RELAY_PERMISSION_MODES) {
        // Compute the expected badge as the strictest among all tools in the area
        let expectedBadge: "runs" | "asks" | "asksBulk" = "runs";
        for (const tool of category.tools) {
          const smallAsks = approvalNeeded(tool, smallInput, mode);
          const largeAsks = approvalNeeded(tool, largeInput, mode);

          let toolBadge: "runs" | "asks" | "asksBulk";
          if (smallAsks) toolBadge = "asks";
          else if (largeAsks) toolBadge = "asksBulk";
          else toolBadge = "runs";

          // Keep the strictest badge: asks > asksBulk > runs
          if (toolBadge === "asks") expectedBadge = "asks";
          else if (toolBadge === "asksBulk" && expectedBadge !== "asks") expectedBadge = "asksBulk";
        }

        // Verify the parity: capabilityBadge computes the same strictest badge
        // that the approval rules for the area's tools would produce
        const badge = capabilityBadge(category.tools, mode);
        expect(badge).toBe(expectedBadge);
      }
    }
  });
});

const TOPICS = ["read", "write", "run", "organize", "transfer", "settings", "navigation", "backup"] as const;

describe("capabilities: topics for load_tools", () => {
  it("toolsForTopic returns exactly the tools mapped to that topic", () => {
    for (const topic of TOPICS) {
      const expected = Object.entries(CAPABILITY_CATEGORY_BY_TOOL)
        .filter(([, category]) => category === topic)
        .map(([tool]) => tool)
        .sort();
      expect(toolsForTopic(topic).slice().sort()).toEqual(expected);
      expect(expected.length).toBeGreaterThan(0);
    }
  });

  it("the topics partition every tool: none is in two groups, none is unreachable", () => {
    const all = TOPICS.flatMap((topic) => toolsForTopic(topic));
    expect(all.slice().sort()).toEqual(Object.keys(RELAY_TOOL_SCHEMAS).sort());
  });

  it("the core set is the read topic and always holds load_tools itself", () => {
    expect([...CORE_TOOLS].sort()).toEqual(toolsForTopic("read").sort());
    expect(CORE_TOOLS.has("load_tools")).toBe(true);
    expect(CORE_TOOLS.has("send_request")).toBe(false);
  });

  it("the catalog, history and folder tools sit in the topics the prompt promises", () => {
    expect(toolsForTopic("read")).toContain("list_history");
    expect(toolsForTopic("transfer")).toEqual(
      expect.arrayContaining(["list_api_catalog", "import_api_catalog", "export_history"]),
    );
    expect(toolsForTopic("organize")).toEqual(
      expect.arrayContaining(["create_folder", "rename_folder", "delete_folder"]),
    );
  });

  it("loadToolsFirstError carries the code and names the topic to load", () => {
    expect(loadToolsFirstError("send_request")).toBe(
      'load_tools_first: send_request is not enabled; call load_tools with topics ["run"] first',
    );
    expect(loadToolsFirstError("rename_folder")).toContain('topics ["organize"]');
  });
});

describe("capabilities: tools added for explain, undo and import (F3.2-F3.4)", () => {
  const EXPECTED_CATEGORY = {
    explain_response: "run",
    list_changes: "organize",
    undo_change: "organize",
    import_collection: "transfer",
  } as const;

  it.each(Object.entries(EXPECTED_CATEGORY))("[success] %s sits in the %s topic and not in the core set", (tool, topic) => {
    expect(CAPABILITY_CATEGORY_BY_TOOL[tool as keyof typeof CAPABILITY_CATEGORY_BY_TOOL]).toBe(topic);
    expect(toolsForTopic(topic)).toContain(tool);
    expect(CORE_TOOLS.has(tool as never)).toBe(false);
  });

  it("[invalid] loading the wrong topic does not enable them: the error names their own topic", () => {
    expect(loadToolsFirstError("undo_change")).toContain('topics ["organize"]');
    expect(loadToolsFirstError("import_collection")).toContain('topics ["transfer"]');
  });
});

describe("category summary review (F1.9)", () => {
  // Adding a tool to a category changes this list: review that category's
  // CATEGORY_SUMMARY prose, then update the expected names here.
  const REVIEWED_TOOLS: Record<string, string[]> = {"read": ["ask_user", "diff_responses", "generate_docs", "get_active_context", "get_chain", "get_chain_run", "get_collection", "get_environment", "get_last_response", "get_request", "get_tab_request", "get_workspace_summary", "list_environments", "list_history", "load_tools", "query_data", "search_workspace"], "write": ["add_chain_node", "bulk_update_requests", "connect_chain_nodes", "create_chain", "create_chain_from_requests", "create_collection", "create_environment", "create_graphql_request", "create_request", "create_socketio_request", "create_websocket_request", "duplicate_chain", "duplicate_collection", "duplicate_environment", "duplicate_request", "set_active_environment", "set_env_variables", "set_request_auth", "set_request_body", "set_request_headers", "set_request_params", "set_request_scripts", "update_chain_node", "update_request", "update_tab_request"], "run": ["compare_requests", "explain_response", "generate_tests", "get_assertion_results", "get_chain_run_history", "get_endpoint_health", "persist_assertions", "resolve_variables", "run_chain", "send_request", "validate_response_schema"], "organize": ["clear_history", "close_all_tabs", "close_tab", "create_folder", "delete_chain", "delete_chain_node", "delete_collection", "delete_environment", "delete_folder", "delete_requests", "delete_requests_in_collection", "list_changes", "move_item", "open_item", "rename_chain", "rename_collection", "rename_environment", "rename_folder", "undo_change"], "transfer": ["export_curl", "export_environment", "export_history", "export_postman", "generate_code", "import_api_catalog", "import_collection", "import_curl", "list_api_catalog"], "settings": ["get_app_settings", "set_global_variables", "set_language", "set_relay_preferences", "set_setting", "set_theme", "update_proxy_settings"], "navigation": ["open_page", "show_sidebar_tab"], "backup": ["export_backup", "import_backup"]};

  it("[success] every category has one summary and the reviewed tool list matches", () => {
    for (const topic of CAPABILITY_TOPICS) {
      expect(CATEGORY_SUMMARY[topic].length).toBeGreaterThan(0);
    }
    const actual = Object.fromEntries(
      CAPABILITY_TOPICS.map((topic) => [topic, toolsForTopic(topic).sort()]),
    );
    expect(actual).toEqual(REVIEWED_TOOLS);
  });
});
