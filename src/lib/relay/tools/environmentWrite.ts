import {
  downloadEnvironment,
  environmentExportFileName,
} from "@/lib/environmentExport";
import { generateId } from "@/lib/utils";
import type { EnvironmentModel, EnvVariable } from "@/types";
import { commitChange } from "../changeLog";
import { isSensitiveName } from "../redact";
import type { ToolImpl, ToolOutcome } from "./registry";
import type { RelayToolInput } from "./schemas";

/**
 * Environment write tools (SPEC section 5). The model never supplies a secret:
 * a secret variable is created empty and reported in `needsValue` so the user
 * can fill it in themselves.
 */

type VariableInput = NonNullable<
  RelayToolInput<"create_environment">["variables"]
>[number];

const fail = (error: string): ToolOutcome => ({ ok: false, error });

const NOTHING_TO_CHANGE = "nothing to change: upsert and remove were both null";

const SECRET_VALUE_REFUSED = (key: string) =>
  `"${key}" is a secret: its value cannot be set here. Leave the value empty and ask the user to fill it in.`;
const MARK_SECRET = (key: string) =>
  `"${key}" looks like a secret name: set secret to true and leave the value empty, then ask the user to fill it in.`;
const CANNOT_UNSECRET = (key: string) =>
  `"${key}" is already a secret and cannot be made visible`;

const sameKey = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** What the model wanted to store, once the secret rules have been applied. */
type Resolved = { variable: EnvVariable; needsValue: boolean };

function newVariable(input: VariableInput): Resolved | string {
  const value = input.value ?? "";
  if (input.secret) {
    if (value !== "") return SECRET_VALUE_REFUSED(input.key);
    return {
      variable: {
        id: generateId(),
        key: input.key,
        initialValue: "",
        currentValue: "",
        isSecret: true,
      },
      needsValue: true,
    };
  }
  if (value !== "" && isSensitiveName(input.key)) return MARK_SECRET(input.key);
  return {
    variable: {
      id: generateId(),
      key: input.key,
      initialValue: value,
      currentValue: value,
      isSecret: false,
    },
    needsValue: false,
  };
}

function updatedVariable(
  existing: EnvVariable,
  input: VariableInput,
): Resolved | string {
  if (existing.isSecret) {
    if (input.secret === false) return CANNOT_UNSECRET(existing.key);
    if (input.value) return SECRET_VALUE_REFUSED(existing.key);
    return { variable: existing, needsValue: false };
  }
  const value = input.value ?? existing.currentValue;
  const isSecret = input.secret ?? false;
  if (!isSecret && input.value && isSensitiveName(existing.key)) {
    return MARK_SECRET(existing.key);
  }
  return {
    variable: {
      ...existing,
      initialValue: input.value ?? existing.initialValue,
      currentValue: value,
      isSecret,
    },
    needsValue: false,
  };
}

/** Applies removals, then updates matching keys in place and appends new ones. */
function mergeVariables(
  existing: readonly EnvVariable[],
  upsert: readonly VariableInput[],
  remove: readonly string[],
): { variables: EnvVariable[]; needsValue: string[] } | string {
  let variables = existing.filter(
    (variable) => !remove.some((key) => sameKey(key, variable.key)),
  );
  const needsValue: string[] = [];
  for (const input of upsert) {
    const index = variables.findIndex((variable) =>
      sameKey(variable.key, input.key),
    );
    const resolved =
      index < 0 ? newVariable(input) : updatedVariable(variables[index], input);
    if (typeof resolved === "string") return resolved;
    if (resolved.needsValue) needsValue.push(input.key);
    variables =
      index < 0
        ? [...variables, resolved.variable]
        : variables.map((variable, i) =>
            i === index ? resolved.variable : variable,
          );
  }
  return { variables, needsValue };
}

const createEnvironment: ToolImpl<"create_environment"> = {
  name: "create_environment",
  run: async ({ name, variables }, { store, write }) => {
    const trimmed = name.trim();
    if (!trimmed) return fail("name must not be empty");
    if (store.environments().some((env) => sameKey(env.name, trimmed))) {
      return fail(`an environment named "${trimmed}" already exists`);
    }
    const merged = mergeVariables([], variables ?? [], []);
    if (typeof merged === "string") return fail(merged);

    const now = Date.now();
    const environment: EnvironmentModel = {
      id: generateId(),
      name: trimmed,
      variables: merged.variables,
      createdAt: now,
      updatedAt: now,
    };
    return commitChange(
      write,
      {
        entity: "environment",
        entityId: environment.id,
        summary: `Created environment "${trimmed}"`,
        before: null,
        mutate: () => write?.writer.put("environment", environment),
      },
      {
        environmentId: environment.id,
        createdIds: [environment.id],
        needsValue: merged.needsValue,
      },
    );
  },
};

const setEnvVariables: ToolImpl<"set_env_variables"> = {
  name: "set_env_variables",
  refs: ({ environmentId }) => [{ kind: "environment", id: environmentId }],
  run: async ({ environmentId, upsert, remove }, { store, write }) => {
    if (upsert === null && remove === null) return fail(NOTHING_TO_CHANGE);
    const environment = store
      .environments()
      .find((e) => e.id === environmentId);
    if (!environment) return fail(`environment not found: ${environmentId}`);
    const merged = mergeVariables(
      environment.variables,
      upsert ?? [],
      remove ?? [],
    );
    if (typeof merged === "string") return fail(merged);

    return commitChange(
      write,
      {
        entity: "environment",
        entityId: environmentId,
        summary: `Updated variables of "${environment.name}"`,
        before: environment,
        mutate: () =>
          write?.writer.put("environment", {
            ...environment,
            variables: merged.variables,
          }),
      },
      { needsValue: merged.needsValue },
    );
  },
};

const renameEnvironment: ToolImpl<"rename_environment"> = {
  name: "rename_environment",
  refs: ({ id }) => [{ kind: "environment", id }],
  run: async ({ id, name }, { store, write }) => {
    const label = name.trim();
    if (!label) return fail("name must not be empty");
    const environment = store.environments().find((item) => item.id === id);
    if (!environment) return fail(`environment not found: ${id}`);
    if (
      store.environments().some((e) => e.id !== id && sameKey(e.name, label))
    ) {
      return fail(`an environment named "${label}" already exists`);
    }
    return commitChange(write, {
      entity: "environment",
      entityId: id,
      summary: `Renamed environment "${environment.name}" to "${label}"`,
      before: environment,
      mutate: () =>
        write?.writer.put("environment", { ...environment, name: label }),
    });
  },
};

const setActiveEnvironment: ToolImpl<"set_active_environment"> = {
  name: "set_active_environment",
  refs: ({ environmentId }) => [{ kind: "environment", id: environmentId }],
  run: async ({ environmentId }, { store, write }) => {
    const environment = store
      .environments()
      .find((e) => e.id === environmentId);
    if (!environment) return fail(`environment not found: ${environmentId}`);
    return commitChange(write, {
      entity: "activeEnvironment",
      entityId: environmentId,
      // Switching is a change of selection, never a creation, even from "no environment".
      action: "updated",
      summary: `Switched to environment "${environment.name}"`,
      before: store.activeEnvironmentId(),
      mutate: () => write?.writer.setActiveEnvironment(environmentId),
    });
  },
};

const NO_DOWNLOAD = "a file cannot be downloaded here";

/** Downloads one environment with secret values blanked; the result names the file, never a value. */
const exportEnvironment: ToolImpl<"export_environment"> = {
  name: "export_environment",
  refs: ({ id }) => [{ kind: "environment", id }],
  run: ({ id }, { store }) => {
    const environment = store.environments().find((item) => item.id === id);
    if (!environment) return fail(`environment not found: ${id}`);
    if (typeof document === "undefined") return fail(NO_DOWNLOAD);
    downloadEnvironment(environment, {
      includeSecrets: false,
      isSecretKey: isSensitiveName,
    });
    const blanked = environment.variables.filter(
      (variable) => variable.isSecret || isSensitiveName(variable.key),
    ).length;
    return {
      ok: true,
      data: {
        fileName: environmentExportFileName(environment),
        variableCount: environment.variables.length,
        secretValuesBlanked: blanked,
        note: "secret values are blanked in the file; the user fills them in after importing it",
      },
    };
  },
};

export const environmentWriteTools = [
  createEnvironment,
  setEnvVariables,
  renameEnvironment,
  setActiveEnvironment,
  exportEnvironment,
] as const;
