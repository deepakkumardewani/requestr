import { SECRET_VALUE_MASK } from "@/lib/constants";
import type { EnvVariable } from "@/types";

/**
 * Shared `{{VAR}}` autocomplete core used by every surface that offers env
 * variable completion: plain inputs (`EnvAutocompleteInput`) and CodeMirror
 * editors (`CodeEditor`). Pure functions only; the UI layers own rendering.
 */

/** One completion candidate: the variable name plus a display-safe value preview. */
export type EnvOption = {
  key: string;
  preview: string;
  isSecret: boolean;
};

/** An open `{{prefix` right before the caret; `from` is where the name starts. */
export type EnvTrigger = {
  from: number;
  caret: number;
  prefix: string;
};

const OPEN_TRIGGER_BEFORE_CARET = /\{\{([\w.]*)$/;
/** A name tail plus closing braces after the caret, e.g. `ERNAME}}` in `{{US|ERNAME}}`. */
const COMPLETED_TAIL_AFTER_CARET = /^[\w.]*\}\}/;
/** Closing braces left by auto-closing brackets, e.g. `}}` in `{{|}}`. */
const CLOSING_BRACES_AFTER_CARET = /^\}{1,2}/;
const TEMPLATE_CLOSE = "}}";

export function findEnvTrigger(text: string, caret: number): EnvTrigger | null {
  const match = text.slice(0, caret).match(OPEN_TRIGGER_BEFORE_CARET);
  if (!match) return null;
  const prefix = match[1] ?? "";
  return { from: caret - prefix.length, caret, prefix };
}

export function filterEnvOptions(
  options: EnvOption[],
  prefix: string,
): EnvOption[] {
  const needle = prefix.toLowerCase();
  return options.filter((o) => o.key.toLowerCase().startsWith(needle));
}

/**
 * Length of the text after the caret that a completion should replace, so
 * accepting never leaves `{{NAME}}}}` or `{{NAME}}ERNAME}}` behind.
 */
export function replaceableTailLength(textAfterCaret: string): number {
  const completed = textAfterCaret.match(COMPLETED_TAIL_AFTER_CARET);
  if (completed) return completed[0].length;
  return textAfterCaret.match(CLOSING_BRACES_AFTER_CARET)?.[0].length ?? 0;
}

/** Inserts `name}}` at the trigger and returns the new text and caret. */
export function applyEnvCompletion(
  text: string,
  trigger: Pick<EnvTrigger, "from" | "caret">,
  name: string,
): { value: string; caret: number } {
  const tail = replaceableTailLength(text.slice(trigger.caret));
  const insert = `${name}${TEMPLATE_CLOSE}`;
  return {
    value: `${text.slice(0, trigger.from)}${insert}${text.slice(trigger.caret + tail)}`,
    caret: trigger.from + insert.length,
  };
}

/** Preview of a variable's effective value; secrets are always masked. */
export function envValuePreview(variable: EnvVariable): string {
  if (variable.isSecret) return SECRET_VALUE_MASK;
  return variable.currentValue || variable.initialValue;
}

export function toEnvOptions(variables: EnvVariable[]): EnvOption[] {
  return variables
    .filter((v) => v.key.trim().length > 0)
    .map((v) => ({
      key: v.key,
      preview: envValuePreview(v),
      isSecret: v.isSecret,
    }));
}
