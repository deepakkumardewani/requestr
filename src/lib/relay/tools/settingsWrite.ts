import { SECRET_HEADER_NAMES } from "@/lib/backup/secrets";
import { generateId } from "@/lib/utils";
import type { KVPair } from "@/types";
import {
  type ChangeSpec,
  commitChange,
  readSettingsGroup,
  type SettingsGroup,
  writeSettingsGroup,
} from "../changeLog";
import { getSettingDef, type SettingDef } from "../settingsRegistry";
import type { ToolImpl, ToolOutcome } from "./registry";
import { urlProblem } from "./requestWrite";
import { type RelayToolInput, registerRiskContext } from "./schemas";

/**
 * Settings write tools (TOOL-01). Each change is logged per Settings section
 * with the section's previous values, so Undo puts them back. Nothing here can
 * touch the approval mode: no tool input names it (TOOL-05).
 */

const fail = (error: string): ToolOutcome => ({ ok: false, error });

const NOTHING_TO_CHANGE = "nothing to change: every field was null";
const SECRET_HEADER_REFUSED = (key: string) =>
  `"${key}" is a secret header: its value cannot be set here. Leave the value empty and ask the user to fill it in.`;

/** Key on a tool result telling the chat to turn Relay off once the turn is over. */
export const DISABLE_AFTER_TURN = "disableAfterTurn";

const REFUSAL_REASON: Record<string, string> = {
  approvalMode:
    "it decides what Relay may do without asking, so only the user can change it",
  proxyUrl: "it can carry credentials, so only the user can change it",
  analyticsConsent: "privacy consent is the user's own choice",
};
const DEFAULT_REFUSAL_REASON = "only the user can change it";
/** Settings whose own tool validates them more strictly than a generic write can. */
const OWN_TOOL: Record<string, string> = {
  relayEnabled:
    "turning Relay off is deferred to the end of the turn and asks the user first, so use the Relay preferences tool",
  globalHeaders:
    "header values may be secrets and the list is replaced as a whole, so use the global variables tool",
};

const isRgb = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  ["r", "g", "b"].every((channel) => {
    const part = (value as Record<string, unknown>)[channel];
    return (
      Number.isInteger(part) && (part as number) >= 0 && (part as number) <= 255
    );
  });

/** Why `value` does not fit the setting's type, or null when it does. */
function valueProblem({ id, type }: SettingDef, value: unknown): string | null {
  switch (type.kind) {
    case "boolean":
      return typeof value === "boolean" ? null : `"${id}" takes true or false`;
    case "enum":
      return typeof value === "string" && type.options.includes(value)
        ? null
        : `"${id}" must be one of: ${type.options.join(", ")}`;
    case "number":
      return Number.isInteger(value) &&
        (value as number) >= type.min &&
        (value as number) <= type.max
        ? null
        : `"${id}" must be a whole number from ${type.min} to ${type.max}`;
    case "rgb":
      return isRgb(value) ? null : `"${id}" takes {r, g, b} with each 0-255`;
    case "string":
      return typeof value === "string" ? null : `"${id}" takes text`;
  }
}

/** The setting to write, or the refusal that names it and says why. */
function writableSetting(
  id: string,
  value: unknown,
): { def: SettingDef } | { error: string } {
  const def = getSettingDef(id);
  if (!def)
    return {
      error: `unknown setting "${id}"; read get_app_settings for the ids`,
    };
  if (!def.relayWritable)
    return {
      error: `${def.label} ("${id}") cannot be changed by Relay: ${REFUSAL_REASON[id] ?? DEFAULT_REFUSAL_REASON}. Ask the user to change it in Settings.`,
    };
  if (OWN_TOOL[id])
    return {
      error: `${def.label} ("${id}") is not set here: ${OWN_TOOL[id]}.`,
    };
  const problem =
    valueProblem(def, value) ??
    (id === "globalBaseUrl" && value !== ""
      ? urlProblem(value as string)
      : null);
  return problem ? { error: problem } : { def };
}

const hasValue = (value: unknown): boolean => value !== null;

function settingsSpec(
  group: SettingsGroup,
  summary: string,
  changes: Record<string, unknown>,
): ChangeSpec {
  const before = readSettingsGroup(group);
  return {
    entity: "settings",
    entityId: group,
    summary,
    before,
    mutate: () => writeSettingsGroup(group, { ...before, ...changes }),
  };
}

const THEME_LABELS = {
  light: "light",
  dark: "dark",
  system: "the system setting",
} as const;
const LOCALE_LABELS = { en: "English", fr: "French", ja: "Japanese" } as const;

const setTheme: ToolImpl<"set_theme"> = {
  name: "set_theme",
  run: ({ theme }, { write }) =>
    commitChange(
      write,
      settingsSpec(
        "appearance",
        `Switched the theme to ${THEME_LABELS[theme]}`,
        { theme },
      ),
    ),
};

const setLanguage: ToolImpl<"set_language"> = {
  name: "set_language",
  run: ({ locale }, { write }) =>
    commitChange(
      write,
      settingsSpec(
        "language",
        `Changed the language to ${LOCALE_LABELS[locale]}`,
        { locale },
      ),
    ),
};

const setSetting: ToolImpl<"set_setting"> = {
  name: "set_setting",
  run: ({ id, value }, { write }) => {
    const target = writableSetting(id, value);
    if ("error" in target) return fail(target.error);
    const { def } = target;
    return commitChange(write, {
      entity: "settings",
      entityId: def.undoGroup,
      summary: `Changed ${def.label}`,
      before: { value: def.read() },
      mutate: () => def.write(value),
    });
  },
};

const updateProxySettings: ToolImpl<"update_proxy_settings"> = {
  name: "update_proxy_settings",
  run: ({ sslVerify, followRedirects }, { write }) => {
    const changes = Object.fromEntries(
      Object.entries({ sslVerify, followRedirects }).filter(([, value]) =>
        hasValue(value),
      ),
    );
    if (Object.keys(changes).length === 0) return fail(NOTHING_TO_CHANGE);
    return commitChange(
      write,
      settingsSpec("proxy", "Updated the proxy settings", changes),
    );
  },
};

type HeaderInput = NonNullable<
  RelayToolInput<"set_global_variables">["headers"]
>[number];

function toHeaderPair({ key, value, enabled }: HeaderInput): KVPair {
  return { id: generateId(), key, value, enabled: enabled ?? true };
}

const secretHeader = (
  headers: readonly HeaderInput[],
): HeaderInput | undefined =>
  headers.find(
    (header) =>
      header.value !== "" && SECRET_HEADER_NAMES.has(header.key.toLowerCase()),
  );

const setGlobalVariables: ToolImpl<"set_global_variables"> = {
  name: "set_global_variables",
  run: ({ baseUrl, headers }, { write }) => {
    if (baseUrl === null && headers === null) return fail(NOTHING_TO_CHANGE);
    const problem = baseUrl ? urlProblem(baseUrl) : null;
    if (problem) return fail(problem);
    const secret = headers ? secretHeader(headers) : undefined;
    if (secret) return fail(SECRET_HEADER_REFUSED(secret.key));
    const changes: Record<string, unknown> = {};
    if (baseUrl !== null) changes.globalBaseUrl = baseUrl;
    if (headers !== null) changes.globalHeaders = headers.map(toHeaderPair);
    return commitChange(
      write,
      settingsSpec(
        "global",
        "Updated the global base URL and headers",
        changes,
      ),
    );
  },
};

/** Gives `risk()` the current global settings to diff a call against, without schemas.ts touching stores. */
registerRiskContext(() => {
  const { globalBaseUrl, globalHeaders } = readSettingsGroup("global");
  return {
    globalBaseUrl: globalBaseUrl as string,
    globalHeaders: globalHeaders as readonly KVPair[],
  };
});

type RelayPreferencesInput = RelayToolInput<"set_relay_preferences">;

/** Preferences that apply now; turning Relay off waits for the end of the turn. */
function immediateRelayChanges({
  shareValues,
  enabled,
}: RelayPreferencesInput): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries({
      shareValues,
      enabled: enabled === true ? true : null,
    }).filter(([, value]) => hasValue(value)),
  );
}

/** What turning Relay off records, once the turn that asked for it has ended. */
export const disableRelaySpec = (): ChangeSpec =>
  settingsSpec("relay", "Turned Relay off", { enabled: false });

const DISABLE_PENDING_SUMMARY = "Relay will turn off when this reply ends";

const setRelayPreferences: ToolImpl<"set_relay_preferences"> = {
  name: "set_relay_preferences",
  run: async (input, { write }) => {
    const changes = immediateRelayChanges(input);
    const disables = input.enabled === false;
    if (Object.keys(changes).length === 0 && !disables) {
      return fail(NOTHING_TO_CHANGE);
    }
    const deferred = disables ? { [DISABLE_AFTER_TURN]: true } : {};
    if (Object.keys(changes).length === 0) {
      return {
        ok: true,
        data: { summary: DISABLE_PENDING_SUMMARY, ...deferred },
      };
    }
    return commitChange(
      write,
      settingsSpec("relay", "Updated the Relay preferences", changes),
      deferred,
    );
  },
};

export const settingsWriteTools = [
  setTheme,
  setLanguage,
  setSetting,
  updateProxySettings,
  setGlobalVariables,
  setRelayPreferences,
] as const;
