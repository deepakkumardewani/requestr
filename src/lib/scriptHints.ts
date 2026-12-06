/**
 * Globals people carry over from other API tools (Postman's `pm`, a bare
 * `res`/`response`) mapped to the Requestr script API equivalent. Shared by
 * the editor linter (A2) and the runtime error mapping (A3).
 */
const MISTAKEN_SCRIPT_GLOBALS: Readonly<Record<string, string>> = {
  res: "rq.response",
  response: "rq.response",
  pm: "rq",
  environment: "rq.environment",
};

/** The `rq.*` replacement for a mistaken global, or `undefined` if `name` isn't one. */
export function scriptGlobalReplacement(name: string): string | undefined {
  return Object.hasOwn(MISTAKEN_SCRIPT_GLOBALS, name)
    ? MISTAKEN_SCRIPT_GLOBALS[name]
    : undefined;
}

// V8/SpiderMonkey: "res is not defined"; JavaScriptCore: "Can't find variable: res".
const UNDEFINED_NAME_PATTERNS = [
  /^(\w+) is not defined/,
  /^Can't find variable: (\w+)/,
];

/** The identifier a ReferenceError message complains about, if recognisable. */
export function undefinedNameFromMessage(message: string): string | undefined {
  for (const pattern of UNDEFINED_NAME_PATTERNS) {
    const match = message.match(pattern);
    if (match) return match[1];
  }
  return undefined;
}

export function undefinedGlobalMessage(name: string, replacement: string) {
  return `\`${name}\` is not defined — use \`${replacement}\``;
}

export function mistakenGlobalWarning(replacement: string) {
  return `Did you mean \`${replacement}\`?`;
}
