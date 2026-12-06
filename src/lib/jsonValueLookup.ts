/**
 * Maps positions in a JSON document to the value found there, so a viewer that
 * only has text (CodeMirror) can offer per-value actions: copy value, copy
 * JSONPath, save to an environment variable.
 */

export type JsonPathSegment = string | number;

export type JsonValueEntry = {
  /** Start of the entry on its line: the key's opening quote, or the value itself. */
  from: number;
  /** End of the value (exclusive). */
  to: number;
  /** Start of the value text, after any `"key": ` prefix. */
  valueFrom: number;
  segments: JsonPathSegment[];
};

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** `$.users[0].id`; keys that are not identifiers become `$["a-b"]`. */
export function buildJsonPath(segments: readonly JsonPathSegment[]): string {
  return segments.reduce<string>((path, segment) => {
    if (typeof segment === "number") return `${path}[${segment}]`;
    if (IDENTIFIER.test(segment)) return `${path}.${segment}`;
    return `${path}[${JSON.stringify(segment)}]`;
  }, "$");
}

/**
 * Text placed on the clipboard for a value: strings without quotes,
 * everything else as JSON (containers pretty-printed).
 */
export function valueToClipboardText(valueSource: string): string {
  const parsed: unknown = JSON.parse(valueSource);
  if (typeof parsed === "string") return parsed;
  if (parsed !== null && typeof parsed === "object") {
    return JSON.stringify(parsed, null, 2);
  }
  return String(parsed);
}

/** Last path segment that can name a variable, e.g. `["users", 0, "id"]` → `id`. */
export function lastKeySegment(
  segments: readonly JsonPathSegment[],
): string | null {
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i];
    if (typeof segment === "string") return segment;
  }
  return null;
}

/**
 * Indexes every value in `text` in document order. Returns an empty list when
 * the text is not valid JSON (callers then simply offer no actions).
 */
export function indexJsonValues(text: string): JsonValueEntry[] {
  const entries: JsonValueEntry[] = [];
  let pos = 0;

  const skipWhitespace = () => {
    while (pos < text.length && /\s/.test(text[pos])) pos++;
  };

  const readString = (): string => {
    const start = pos;
    pos++;
    while (pos < text.length && text[pos] !== '"') {
      pos += text[pos] === "\\" ? 2 : 1;
    }
    pos++;
    return JSON.parse(text.slice(start, pos)) as string;
  };

  const readValue = (segments: JsonPathSegment[], from: number): void => {
    skipWhitespace();
    const valueFrom = pos;
    const entry: JsonValueEntry = { from, to: pos, valueFrom, segments };
    entries.push(entry);
    const open = text[pos];
    if (open === "{") readObject(segments);
    else if (open === "[") readArray(segments);
    else if (open === '"') readString();
    else while (pos < text.length && !/[\s,\]}]/.test(text[pos])) pos++;
    entry.to = pos;
  };

  const readObject = (segments: JsonPathSegment[]): void => {
    pos++;
    skipWhitespace();
    while (pos < text.length && text[pos] !== "}") {
      const keyFrom = pos;
      const key = readString();
      skipWhitespace();
      pos++; // ":"
      readValue([...segments, key], keyFrom);
      skipWhitespace();
      if (text[pos] === ",") pos++;
      skipWhitespace();
    }
    pos++;
  };

  const readArray = (segments: JsonPathSegment[]): void => {
    pos++;
    skipWhitespace();
    let index = 0;
    while (pos < text.length && text[pos] !== "]") {
      skipWhitespace();
      readValue([...segments, index++], pos);
      skipWhitespace();
      if (text[pos] === ",") pos++;
      skipWhitespace();
    }
    pos++;
  };

  try {
    readValue([], pos);
  } catch {
    // Malformed JSON: no per-value actions rather than wrong ones.
    return [];
  }
  return entries;
}

/**
 * Innermost entry covering `offset`. Indentation snaps to the line's first
 * token so clicking left of a key still targets that key.
 */
export function findEntryAtOffset(
  text: string,
  entries: readonly JsonValueEntry[],
  offset: number,
): JsonValueEntry | null {
  let target = offset;
  while (
    target < text.length &&
    (text[target] === " " || text[target] === "\t")
  ) {
    target++;
  }

  let low = 0;
  let high = entries.length - 1;
  let candidate = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (entries[mid].from <= target) {
      candidate = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  for (let i = candidate; i >= 0; i--) {
    if (entries[i].to > target) return entries[i];
  }
  return null;
}
