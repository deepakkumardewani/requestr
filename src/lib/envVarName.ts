import { generateId } from "@/lib/utils";
import type { EnvVariable } from "@/types";

const FALLBACK_ENV_NAME = "VALUE";

/** `accessToken` → `ACCESS_TOKEN`, `user-id` → `USER_ID`, `userID` → `USER_ID`. */
export function toEnvVarName(key: string): string {
  const name = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  if (!name) return FALLBACK_ENV_NAME;
  return /^[0-9]/.test(name) ? `_${name}` : name;
}

/**
 * Sets `key` to `value`. An existing variable keeps its id and initial value;
 * a new one starts with an empty initial value, like `setVariable` does.
 */
export function upsertEnvVariable(
  variables: readonly EnvVariable[],
  entry: { key: string; value: string; isSecret: boolean },
): EnvVariable[] {
  const { key, value, isSecret } = entry;
  if (variables.some((v) => v.key === key)) {
    return variables.map((v) =>
      v.key === key ? { ...v, currentValue: value, isSecret } : v,
    );
  }
  return [
    ...variables,
    {
      id: generateId(),
      key,
      initialValue: "",
      currentValue: value,
      isSecret,
    },
  ];
}
