"use client";

import { useMemo } from "react";
import { type EnvOption, toEnvOptions } from "@/lib/envAutocomplete";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";

/** `{{VAR}}` completion options (name + masked-if-secret preview) for the active environment. */
export function useEnvVariableOptions(): EnvOption[] {
  const activeEnv = useEnvironmentsStore((s) =>
    s.environments.find((e) => e.id === s.activeEnvId),
  );
  return useMemo(() => toEnvOptions(activeEnv?.variables ?? []), [activeEnv]);
}
