/** @vitest-environment happy-dom */

import { beforeEach, describe, expect, it } from "vitest";
import { useRelayPermissionStore } from "@/stores/useRelayPermissionStore";
import { useRelayStore } from "@/stores/useRelayStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { createFakeWriteContext } from "../testing/changeLogTestKit";
import { DEFAULT_REDACT_CONTEXT } from "../redact";
import { SETTINGS_REGISTRY } from "../settingsRegistry";
import { appSettingsTools } from "./appSettings";
import { createRegistry, executeTool } from "./registry";

const registry = createRegistry(appSettingsTools);

async function readSettings() {
  const fake = createFakeWriteContext();
  // Calls the tool itself: the registry's own serializer redacts again on top.
  const out = await registry.get("get_app_settings")!.run({}, {
    store: fake.store,
    redact: DEFAULT_REDACT_CONTEXT,
    write: fake.write,
  });
  expect(out.ok).toBe(true);
  const { settings } = (out as { data: { settings: Record<string, any> } }).data;
  return settings;
}

const HEADERS = [
  { id: "h1", key: "Authorization", value: "Bearer abc", enabled: true },
  { id: "h2", key: "Accept", value: "text/plain", enabled: true },
];

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.getState().setSetting("proxyUrl", "http://user:hunter2@proxy.test:8080");
  useSettingsStore.getState().setSetting("globalHeaders", HEADERS);
  useSettingsStore.getState().setSetting("globalBaseUrl", "https://api.test");
  useRelayStore.getState().setShareValues(false);
});

describe("get_app_settings", () => {
  it("[success] masks proxy password and secret header values when values are not shared", async () => {
    const data = await readSettings();
    expect(data.proxyUrl.value).toBe("http://user:@proxy.test:8080");
    expect(JSON.stringify(data)).not.toContain("hunter2");
    expect(data.globalHeaders.value).toEqual([
      { id: "h1", key: "Authorization", value: "", enabled: true },
      HEADERS[1],
    ]);
    expect(data.globalBaseUrl.value).toBe("https://api.test");
  });

  it("[success] shows secret header values when the user shares values, proxy stays masked", async () => {
    useRelayStore.getState().setShareValues(true);
    const data = await readSettings();
    expect(data.globalHeaders.value).toEqual(HEADERS);
    expect(data.proxyUrl.value).toBe("http://user:@proxy.test:8080");
    expect(data.shareValues.value).toBe(true);
  });

  it("[success] returns every registry setting and none without a UI control", async () => {
    const data = await readSettings();
    expect(Object.keys(data).sort()).toEqual(SETTINGS_REGISTRY.map((d) => d.id).sort());
    expect(data.pinnedRequestIds).toBeUndefined();
  });

  it("[success] defaults the theme to dark and reports a stored theme", async () => {
    expect((await readSettings()).theme.value).toBe("dark");
    localStorage.setItem("theme", "light");
    expect((await readSettings()).theme.value).toBe("light");
  });

  it("[success] marks approval mode, proxy URL and analytics consent as not writable by Relay", async () => {
    const data = await readSettings();
    expect(data.approvalMode.value).toBe(useRelayPermissionStore.getState().mode);
    for (const id of ["approvalMode", "proxyUrl", "analyticsConsent"]) {
      expect(data[id].relayWritable).toBe(false);
    }
    expect(data.theme.relayWritable).toBe(true);
  });

  it("[invalid] takes no input, so a mode or any other field is rejected", async () => {
    const fake = createFakeWriteContext();
    const out = await executeTool(registry, "get_app_settings", { permissionMode: "skip" }, {
      store: fake.store,
      redact: DEFAULT_REDACT_CONTEXT,
      write: fake.write,
    });
    expect(out.ok).toBe(false);
  });
});
