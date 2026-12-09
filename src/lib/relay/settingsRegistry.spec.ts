/** @vitest-environment happy-dom */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { useRelayPermissionStore } from "@/stores/useRelayPermissionStore";
import { useRelayStore } from "@/stores/useRelayStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useUIStore } from "@/stores/useUIStore";
import {
  getSettingDef,
  readSettingForModel,
  type SettingDef,
  SETTINGS_REGISTRY,
} from "./settingsRegistry";

const SECTIONS_DIR = join(process.cwd(), "src/components/settings");

/** AppSettings keys with no Settings page control; each reason is why Relay never sees them. */
const EXCLUDED_STORE_KEYS: Record<string, string> = {
  pinnedRequestIds: "sidebar pins, changed by pinning a request",
  autoExpandExplainer: "dismissed from the explainer itself, no Settings control",
  chainMigrationV5: "migration flag",
};

/** Settings page store actions that are not settings (dialogs, history, threads). */
const NON_SETTING_ACTIONS = new Set([
  "setSetting",
  "clearHistory",
  "setIsImportOpen",
  "setActiveThreadId",
]);

/** Section:store action -> registry id, for controls that do not go through setSetting("key"). */
const ACTION_TO_ID: Record<string, string> = {
  "GeneralSection.tsx:setEnabled": "analyticsConsent",
  "RelaySection.tsx:setEnabled": "relayEnabled",
  "RelaySection.tsx:setShareValues": "shareValues",
  "RelaySection.tsx:setMaxSteps": "maxSteps",
  "RelaySection.tsx:setMode": "approvalMode",
};

const ids = new Set(SETTINGS_REGISTRY.map((def) => def.id));

const sectionFiles = () =>
  readdirSync(SECTIONS_DIR).filter(
    (name) => name.endsWith("Section.tsx") || name === "RelayMaxStepsInput.tsx",
  );

const source = (file: string) => readFileSync(join(SECTIONS_DIR, file), "utf8");

function storeKeys(): string[] {
  return Object.entries(useSettingsStore.getState())
    .filter(([key, value]) => typeof value !== "function" && key !== "hydrated")
    .map(([key]) => key);
}

describe("coverage guard", () => {
  it("[invariant] every AppSettings key is mapped in the registry or explicitly excluded", () => {
    const unaccounted = storeKeys().filter(
      (key) => !ids.has(key) && !(key in EXCLUDED_STORE_KEYS),
    );
    expect(unaccounted).toEqual([]);
  });

  it("[invariant] an excluded key is not also mapped, so the exclusion list stays honest", () => {
    for (const key of Object.keys(EXCLUDED_STORE_KEYS)) {
      expect(ids.has(key)).toBe(false);
    }
  });

  it("[invariant] every setSetting key used by a Settings page section is mapped or excluded", () => {
    const used = sectionFiles().flatMap((file) =>
      [...source(file).matchAll(/setSetting\(\s*"(\w+)"/g)].map((m) => m[1]),
    );
    expect(used.length).toBeGreaterThan(0);
    const unaccounted = used.filter(
      (key) => !ids.has(key) && !(key in EXCLUDED_STORE_KEYS),
    );
    expect(unaccounted).toEqual([]);
  });

  it("[invariant] every other store action a section calls maps to a registry id or is a known non-setting", () => {
    const unaccounted: string[] = [];
    for (const file of sectionFiles()) {
      const actions = [
        ...source(file).matchAll(/Store\(\(s\) => s\.(set\w+)/g),
      ].map((m) => m[1]);
      for (const action of actions) {
        if (NON_SETTING_ACTIONS.has(action)) continue;
        const id = ACTION_TO_ID[`${file}:${action}`];
        if (!id || !ids.has(id)) unaccounted.push(`${file}:${action}`);
      }
    }
    expect(unaccounted).toEqual([]);
  });

  it("[invariant] the chain concurrency and theme controls stay mapped", () => {
    expect(source("GeneralSection.tsx")).toContain("onChainConcurrencyChange");
    expect(ids.has("chainConcurrency")).toBe(true);
    expect(ids.has("theme")).toBe(true);
  });

  it("[invariant] a guard-detected key missing from the registry would be reported", () => {
    const withExtra = [...storeKeys(), "brandNewSetting"];
    const unaccounted = withExtra.filter(
      (key) => !ids.has(key) && !(key in EXCLUDED_STORE_KEYS),
    );
    expect(unaccounted).toEqual(["brandNewSetting"]);
  });
});

describe("registry shape", () => {
  it("[invariant] ids and undo groups are unique so any single key restores alone", () => {
    expect(ids.size).toBe(SETTINGS_REGISTRY.length);
    const groups = new Set(SETTINGS_REGISTRY.map((def) => def.undoGroup));
    expect(groups.size).toBe(SETTINGS_REGISTRY.length);
  });

  it("[invariant] exactly the approval mode, proxy URL and analytics consent are off-limits to Relay", () => {
    const locked = SETTINGS_REGISTRY.filter((def) => !def.relayWritable)
      .map((def) => def.id)
      .sort();
    expect(locked).toEqual(["analyticsConsent", "approvalMode", "proxyUrl"]);
  });

  it("[success] looks a setting up by id and returns undefined for an unknown id", () => {
    expect(getSettingDef("sslVerify")?.label).toBe("SSL verification");
    expect(getSettingDef("nope")).toBeUndefined();
  });

  it("[invariant] number settings carry a sane range", () => {
    const numbers = SETTINGS_REGISTRY.filter((d) => d.type.kind === "number");
    expect(numbers.map((d) => d.id).sort()).toEqual([
      "chainConcurrency",
      "maxSteps",
    ]);
    for (const { type } of numbers) {
      if (type.kind === "number") expect(type.min).toBeLessThan(type.max);
    }
  });
});

const sample = (def: SettingDef): unknown => {
  switch (def.type.kind) {
    case "boolean":
      return !def.read();
    case "enum":
      return def.type.options.find((o) => o !== def.read());
    case "number":
      return def.type.min;
    case "rgb":
      return { r: 1, g: 2, b: 3 };
    case "string":
      return "https://example.test";
  }
};

describe("read and write", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("[success] every writable setting reads back the value written through its own store", () => {
    for (const def of SETTINGS_REGISTRY.filter(
      (d) => d.relayWritable && d.id !== "globalHeaders",
    )) {
      const value = sample(def);
      def.write(value);
      expect(def.read(), def.id).toEqual(value);
    }
  });

  it("[success] the user-only settings still write through their own stores", () => {
    getSettingDef("approvalMode")?.write("skip");
    expect(useRelayPermissionStore.getState().mode).toBe("skip");
    useRelayPermissionStore.getState().setMode("review");
    getSettingDef("analyticsConsent")?.write(false);
    expect(getSettingDef("analyticsConsent")?.read()).toBe(false);
    getSettingDef("analyticsConsent")?.write(true);
    expect(getSettingDef("analyticsConsent")?.read()).toBe(true);
  });

  it("[success] reads the stores the Settings page reads", () => {
    useUIStore.getState().setChainConcurrency(3);
    useRelayStore.getState().setMaxSteps(25);
    expect(getSettingDef("chainConcurrency")?.read()).toBe(3);
    expect(getSettingDef("maxSteps")?.read()).toBe(25);
    useRelayPermissionStore.getState().setMode("always-ask");
    expect(getSettingDef("approvalMode")?.read()).toBe("always-ask");
  });

  it("[success] the theme reads as dark until one is stored", () => {
    const theme = getSettingDef("theme");
    expect(theme?.read()).toBe("dark");
    theme?.write("light");
    expect(theme?.read()).toBe("light");
  });
});

describe("readSettingForModel", () => {
  it("[success] returns plain values untouched", () => {
    const def = getSettingDef("sslVerify") as SettingDef;
    useSettingsStore.getState().setSetting("sslVerify", false);
    expect(readSettingForModel(def, false)).toBe(false);
  });

  it("[success] strips a proxy password whether or not values are shared", () => {
    useSettingsStore.getState().setSetting("proxyUrl", "http://u:pw@proxy.test:8080");
    const def = getSettingDef("proxyUrl") as SettingDef;
    expect(readSettingForModel(def, false)).toBe("http://u:@proxy.test:8080");
    expect(readSettingForModel(def, true)).toBe("http://u:@proxy.test:8080");
  });

  it("[success] blanks secret header values unless values are shared", () => {
    useSettingsStore.getState().setSetting("globalHeaders", [
      { id: "1", key: "Authorization", value: "Bearer x", enabled: true },
      { id: "2", key: "X-Plain", value: "ok", enabled: true },
    ]);
    const def = getSettingDef("globalHeaders") as SettingDef;
    const hidden = readSettingForModel(def, false) as { value: string }[];
    expect(hidden.map((h) => h.value)).toEqual(["", "ok"]);
    const shown = readSettingForModel(def, true) as { value: string }[];
    expect(shown.map((h) => h.value)).toEqual(["Bearer x", "ok"]);
  });
});
