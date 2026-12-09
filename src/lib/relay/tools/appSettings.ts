import { useRelayStore } from "@/stores/useRelayStore";
import { readSettingForModel, SETTINGS_REGISTRY } from "../settingsRegistry";
import type { ToolImpl } from "./registry";

/**
 * Read-only view of every registry setting (TOOL-01). Each setting masks its own
 * secrets (proxy credentials always, header values unless the user shares values).
 */

const getAppSettings: ToolImpl<"get_app_settings"> = {
  name: "get_app_settings",
  run: () => {
    const { shareValues } = useRelayStore.getState();
    const settings = Object.fromEntries(
      SETTINGS_REGISTRY.map((def) => [
        def.id,
        {
          value: readSettingForModel(def, shareValues),
          section: def.section,
          label: def.label,
          relayWritable: def.relayWritable,
        },
      ]),
    );
    return { ok: true, data: { settings } };
  },
};

export const appSettingsTools = [getAppSettings] as const;
