import type { EnvironmentModel } from "@/types";

export const SECRET_MASK = "••••••";

export type EnvironmentExportOptions = {
  includeSecrets: boolean;
  /** Also hides variables whose name looks secret even when they are not flagged. */
  isSecretKey?: (key: string) => boolean;
};

type ExportedVariable = {
  key: string;
  initialValue: string;
  currentValue: string;
  isSecret: boolean;
};

export type EnvironmentExport = {
  name: string;
  variables: ExportedVariable[];
};

const maskIfFilled = (value: string): string => (value ? SECRET_MASK : "");

/** Serialize an environment for export; secret values are masked unless opted in. */
export function serializeEnvironment(
  env: EnvironmentModel,
  { includeSecrets, isSecretKey }: EnvironmentExportOptions,
): EnvironmentExport {
  return {
    name: env.name,
    variables: env.variables.map((variable) => {
      const secret =
        variable.isSecret || (isSecretKey?.(variable.key) ?? false);
      const hide = secret && !includeSecrets;
      return {
        key: variable.key,
        initialValue: hide
          ? maskIfFilled(variable.initialValue)
          : variable.initialValue,
        currentValue: hide
          ? maskIfFilled(variable.currentValue)
          : variable.currentValue,
        isSecret: variable.isSecret,
      };
    }),
  };
}

export function environmentExportFileName(env: EnvironmentModel): string {
  const slug = env.name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${slug || "environment"}.env.json`;
}

/** Trigger a browser download of the serialized environment. */
export function downloadEnvironment(
  env: EnvironmentModel,
  options: EnvironmentExportOptions,
): void {
  const json = JSON.stringify(serializeEnvironment(env, options), null, 2);
  const url = URL.createObjectURL(
    new Blob([json], { type: "application/json" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = environmentExportFileName(env);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
