export type LogLevel = "error" | "warn" | "log";

export type FormattedLogLine = {
  prefix: string;
  level: LogLevel;
  json?: string;
};

const JSON_INDENT = 2;
const LEVEL_PREFIX = /^\[(error|warn)\]\s*/;
const TAG_PREFIX = /^(?:\[[A-Za-z][\w-]*\]\s*)+/;

function detectLevel(line: string): LogLevel {
  const match = LEVEL_PREFIX.exec(line);
  return match ? (match[1] as LogLevel) : "log";
}

function tryPrettyJson(candidate: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(candidate);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    return JSON.stringify(parsed, null, JSON_INDENT);
  } catch {
    return undefined;
  }
}

/**
 * Splits a console line into its text prefix (level tag / header) and an
 * optional pretty-printed JSON object or array found at the end of the line.
 */
export function formatLogLine(line: string): FormattedLogLine {
  const level = detectLevel(line);
  const tagLength = TAG_PREFIX.exec(line)?.[0].length ?? 0;
  const found = line.slice(tagLength).search(/[{[]/);
  if (found === -1) return { prefix: line, level };
  const braceAt = tagLength + found;

  const json = tryPrettyJson(line.slice(braceAt).trim());
  if (json === undefined) return { prefix: line, level };

  return { prefix: line.slice(0, braceAt).trimEnd(), level, json };
}
