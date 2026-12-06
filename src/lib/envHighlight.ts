/** How a piece of input text relates to the active environment. */
export type EnvSegmentKind = "plain" | "valid" | "empty" | "missing";

export type EnvSegment = { text: string; kind: EnvSegmentKind };

/** A closed `{{ name }}` reference; unclosed `{{abc` never matches, so it stays plain. */
const ENV_REFERENCE = /\{\{([^{}]*)\}\}/g;

function kindOf(
  name: string,
  vars: Readonly<Record<string, string>>,
): EnvSegmentKind {
  if (!Object.hasOwn(vars, name)) return "missing";
  return vars[name] === "" ? "empty" : "valid";
}

/**
 * Splits `text` into plain runs and `{{name}}` references, each reference
 * tagged by whether the active environment resolves it to a value (valid),
 * defines it blank (empty) or lacks it (missing). Segments concatenate back
 * to the exact input. `vars` is the name-to-value map from `buildActiveEnvVars`.
 */
export function tokenizeEnvText(
  text: string,
  vars: Readonly<Record<string, string>>,
): EnvSegment[] {
  const segments: EnvSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(ENV_REFERENCE)) {
    if (match.index > cursor) {
      segments.push({ text: text.slice(cursor, match.index), kind: "plain" });
    }
    segments.push({ text: match[0], kind: kindOf(match[1].trim(), vars) });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), kind: "plain" });
  }
  return segments;
}
