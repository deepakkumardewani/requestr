import { redactHeaderList, redactProxyUrl } from "@/lib/backup/secrets";
import { useAnalyticsStore } from "@/stores/useAnalyticsStore";
import { useRelayPermissionStore } from "@/stores/useRelayPermissionStore";
import { useRelayStore } from "@/stores/useRelayStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import {
  MAX_CHAIN_CONCURRENCY,
  MIN_CHAIN_CONCURRENCY,
  useUIStore,
} from "@/stores/useUIStore";
import type { AppSettings } from "@/types";
import { applyStoredTheme, readStoredTheme } from "./changeLog";
import { RELAY_MAX_MAX_STEPS, RELAY_MIN_MAX_STEPS } from "./constants";
import { RELAY_PERMISSION_MODES } from "./permission";

/**
 * One list of every Settings page option (TOOL-01). Settings live in several
 * stores, so each entry reads and writes through its own store. Ids with no UI
 * control (pinned request ids, migration flags) are deliberately absent.
 */

const DEFAULT_THEME = "dark";

export type SettingType =
  | { kind: "boolean" }
  | { kind: "string" }
  | { kind: "enum"; options: readonly string[] }
  | { kind: "number"; min: number; max: number }
  | { kind: "rgb" };

export type SettingDef = {
  id: string;
  section: string;
  label: string;
  description: string;
  type: SettingType;
  read: () => unknown;
  write: (value: unknown) => void;
  /** Undo group recorded in the change log; one per setting so any single key restores. */
  undoGroup: string;
  /** False for settings Relay may read but never change. */
  relayWritable: boolean;
  /** Masks the value for the model; present only on settings that can carry credentials. */
  secret?: (value: unknown, shareValues: boolean) => unknown;
};

type SettingsStoreKey = Exclude<
  keyof AppSettings,
  "pinnedRequestIds" | "theme" | "autoExpandExplainer"
>;

type Meta = Pick<SettingDef, "section" | "label" | "description" | "type"> &
  Partial<Pick<SettingDef, "relayWritable" | "secret">>;

function define(
  id: string,
  meta: Meta,
  access: Pick<SettingDef, "read" | "write">,
): SettingDef {
  return { id, undoGroup: id, relayWritable: true, ...meta, ...access };
}

/** A setting backed by one key of the settings store, written through the action the UI calls. */
function storeSetting(key: SettingsStoreKey, meta: Meta): SettingDef {
  return define(key, meta, {
    read: () => useSettingsStore.getState()[key],
    write: (value) =>
      (
        useSettingsStore.getState().setSetting as (
          key: string,
          value: unknown,
        ) => void
      )(key, value),
  });
}

const BOOLEAN: SettingType = { kind: "boolean" };

export const SETTINGS_REGISTRY: readonly SettingDef[] = [
  storeSetting("locale", {
    section: "Language",
    label: "Language",
    description: "Interface language.",
    type: { kind: "enum", options: ["en", "fr", "ja"] },
  }),
  storeSetting("showHealthMonitor", {
    section: "General",
    label: "Health indicators",
    description: "Show request health indicators.",
    type: BOOLEAN,
  }),
  storeSetting("showCodeGen", {
    section: "General",
    label: "Code generation panel",
    description: "Show the code generation panel on requests.",
    type: BOOLEAN,
  }),
  storeSetting("codeGenLang", {
    section: "General",
    label: "Code generation language",
    description: "Language the code generation panel uses.",
    type: { kind: "string" },
  }),
  define(
    "chainConcurrency",
    {
      section: "General",
      label: "Chain concurrency",
      description: "How many chain steps run in parallel.",
      type: {
        kind: "number",
        min: MIN_CHAIN_CONCURRENCY,
        max: MAX_CHAIN_CONCURRENCY,
      },
    },
    {
      read: () => useUIStore.getState().chainConcurrency,
      write: (value) =>
        useUIStore.getState().setChainConcurrency(value as number),
    },
  ),
  storeSetting("autoLayoutOnOpen", {
    section: "General",
    label: "Auto layout on open",
    description: "Lay out a chain automatically when it opens.",
    type: BOOLEAN,
  }),
  storeSetting("confirmCloseUnsavedTabs", {
    section: "General",
    label: "Ask before closing unsaved tabs",
    description: "Confirm before closing a tab with unsaved changes.",
    type: BOOLEAN,
  }),
  storeSetting("globalBaseUrl", {
    section: "Global",
    label: "Global base URL",
    description: "Base URL prepended to relative request URLs.",
    type: { kind: "string" },
  }),
  storeSetting("globalHeaders", {
    section: "Global",
    label: "Global headers",
    description: "Headers added to every request.",
    type: { kind: "string" },
    secret: (value, shareValues) =>
      shareValues
        ? value
        : redactHeaderList(value as AppSettings["globalHeaders"]),
  }),
  define(
    "theme",
    {
      section: "Appearance",
      label: "Theme",
      description: "Light, dark or system colour theme.",
      type: { kind: "enum", options: ["light", "dark", "system"] },
    },
    {
      read: () => readStoredTheme() ?? DEFAULT_THEME,
      write: (value) => applyStoredTheme(value as string | null),
    },
  ),
  storeSetting("accentColor", {
    section: "Appearance",
    label: "Accent colour",
    description: "Accent colour as an RGB triple.",
    type: { kind: "rgb" },
  }),
  storeSetting("reducedMotion", {
    section: "Appearance",
    label: "Reduced motion",
    description: "Follow the system, or force animations off or on.",
    type: { kind: "enum", options: ["system", "on", "off"] },
  }),
  storeSetting("sslVerify", {
    section: "Proxy",
    label: "SSL verification",
    description: "Verify TLS certificates on outgoing requests.",
    type: BOOLEAN,
  }),
  storeSetting("followRedirects", {
    section: "Proxy",
    label: "Follow redirects",
    description: "Follow HTTP redirects automatically.",
    type: BOOLEAN,
  }),
  storeSetting("proxyUrl", {
    section: "Proxy",
    label: "Proxy URL",
    description: "Proxy that outgoing requests go through.",
    type: { kind: "string" },
    relayWritable: false,
    secret: (value) => redactProxyUrl(value as string),
  }),
  define(
    "relayEnabled",
    {
      section: "Relay",
      label: "Relay enabled",
      description: "Turn the Relay assistant on or off.",
      type: BOOLEAN,
    },
    {
      read: () => useRelayStore.getState().enabled,
      write: (value) => useRelayStore.getState().setEnabled(value as boolean),
    },
  ),
  define(
    "shareValues",
    {
      section: "Relay",
      label: "Share values",
      description: "Let Relay see secret header and variable values.",
      type: BOOLEAN,
    },
    {
      read: () => useRelayStore.getState().shareValues,
      write: (value) =>
        useRelayStore.getState().setShareValues(value as boolean),
    },
  ),
  define(
    "maxSteps",
    {
      section: "Relay",
      label: "Max steps",
      description: "Most tool steps Relay takes in one turn.",
      type: {
        kind: "number",
        min: RELAY_MIN_MAX_STEPS,
        max: RELAY_MAX_MAX_STEPS,
      },
    },
    {
      read: () => useRelayStore.getState().maxSteps,
      write: (value) => useRelayStore.getState().setMaxSteps(value as number),
    },
  ),
  define(
    "approvalMode",
    {
      section: "Relay",
      label: "Approval mode",
      description: "How Relay asks before changing things.",
      type: { kind: "enum", options: RELAY_PERMISSION_MODES },
      relayWritable: false,
    },
    {
      read: () => useRelayPermissionStore.getState().mode,
      write: (value) =>
        useRelayPermissionStore
          .getState()
          .setMode(value as (typeof RELAY_PERMISSION_MODES)[number]),
    },
  ),
  define(
    "analyticsConsent",
    {
      section: "Privacy",
      label: "Analytics consent",
      description: "Share anonymous usage analytics.",
      type: BOOLEAN,
      relayWritable: false,
    },
    {
      read: () => useAnalyticsStore.getState().enabled,
      write: (value) =>
        useAnalyticsStore.getState().setEnabled(value as boolean),
    },
  ),
];

const BY_ID = new Map(SETTINGS_REGISTRY.map((def) => [def.id, def]));

export const getSettingDef = (id: string): SettingDef | undefined =>
  BY_ID.get(id);

/** The value as the model may see it: secrets are masked per `secret`. */
export function readSettingForModel(
  def: SettingDef,
  shareValues: boolean,
): unknown {
  const value = def.read();
  return def.secret ? def.secret(value, shareValues) : value;
}
