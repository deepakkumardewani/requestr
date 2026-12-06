import { buildActiveEnvVars } from "@/lib/activeEnvVars";
import {
  type RunScriptInput,
  type RunScriptResult,
  runScript,
  type ScriptEnvWrite,
} from "@/lib/scriptRunner";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

/** `RunScriptInput` minus `env`, kept as a pre/post union. */
export type ActiveEnvScriptInput = DistributiveOmit<RunScriptInput, "env">;

export type ActiveEnvScriptResult = RunScriptResult & {
  /** True when the script set variables but there was no active env to hold them. */
  envWritesDropped: boolean;
};

/** Upserts script writes into the active env (persisted by the store). False if none is active. */
export function applyScriptEnvWrites(writes: ScriptEnvWrite[]): boolean {
  const { environments, activeEnvId, setVariable } =
    useEnvironmentsStore.getState();
  if (!environments.some((env) => env.id === activeEnvId)) return false;
  for (const { key, value } of writes) setVariable(key, value);
  return true;
}

function droppedWritesLog(writes: ScriptEnvWrite[]): string {
  const keys = writes.map((w) => w.key).join(", ");
  return `[warn] No active environment — rq.environment.set ignored for: ${keys}`;
}

/** The active environment's variables as they are right now (read live, never cached). */
export function readActiveEnvVars(): Record<string, string> {
  const { environments, activeEnvId } = useEnvironmentsStore.getState();
  return buildActiveEnvVars(environments, activeEnvId);
}

/**
 * Runs a script against the live active environment and applies its env
 * writes. Store side effects live here so `runScript` stays pure.
 */
export function runScriptOnActiveEnv(
  input: ActiveEnvScriptInput,
): ActiveEnvScriptResult {
  const result = runScript({ ...input, env: readActiveEnvVars() });
  if (result.envWrites.length === 0) {
    return { ...result, envWritesDropped: false };
  }
  const applied = applyScriptEnvWrites(result.envWrites);
  if (applied) return { ...result, envWritesDropped: false };
  return {
    ...result,
    logs: [...result.logs, droppedWritesLog(result.envWrites)],
    envWritesDropped: true,
  };
}
