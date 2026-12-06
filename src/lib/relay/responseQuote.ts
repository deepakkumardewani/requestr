import { UNTRUSTED_BODY_CLOSE, UNTRUSTED_BODY_OPEN } from "./fence";

/**
 * Tells a code block Relay quoted from a server response apart from one it
 * authored as a proposal, so "Apply" is only offered for proposals.
 *
 * Server bodies reach Relay only inside the untrusted-body fence, so those
 * fenced texts are the quote sources. Bodies may be head/tail truncated and
 * Relay may pretty-print or omit keys, so matching works on leaf tokens
 * (`"key":value` pairs and primitive array items) against the minified
 * source text, not on whole-document equality.
 */

/** Bounds the walk over a tool output; outputs are capped well below this. */
const MAX_OUTPUT_DEPTH = 8;

/** Every response body (fence stripped) found anywhere in a tool output. */
export function collectResponseBodies(output: unknown, depth = 0): string[] {
  if (depth > MAX_OUTPUT_DEPTH) return [];
  if (typeof output === "string") {
    const start = output.indexOf(UNTRUSTED_BODY_OPEN);
    const end = output.lastIndexOf(UNTRUSTED_BODY_CLOSE);
    return start === -1 || end <= start
      ? []
      : [output.slice(start + UNTRUSTED_BODY_OPEN.length, end)];
  }
  if (output === null || typeof output !== "object") return [];
  return Object.values(output).flatMap((value) =>
    collectResponseBodies(value, depth + 1),
  );
}

/** Drops whitespace outside string literals, so pretty and compact JSON compare equal. */
export function minifyJsonText(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      out += char;
      if (char === "\\") out += text[++i] ?? "";
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
      out += char;
    } else if (!/\s/.test(char)) {
      out += char;
    }
  }
  return out;
}

function leafTokens(value: unknown, tokens: string[]): string[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item !== null && typeof item === "object") leafTokens(item, tokens);
      else tokens.push(JSON.stringify(item));
    }
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (item !== null && typeof item === "object") leafTokens(item, tokens);
      else tokens.push(`${JSON.stringify(key)}:${JSON.stringify(item)}`);
    }
  }
  return tokens;
}

function parseJson(code: string): unknown {
  try {
    return JSON.parse(code);
  } catch {
    // Not JSON, so it cannot be a quoted JSON response: callers treat it as authored.
    return undefined;
  }
}

const TOKEN_BEFORE = new Set(["[", "{", ",", ":"]);
const TOKEN_AFTER = new Set([",", "]", "}"]);

/** Whole-token containment, so `"id":1` never matches inside `"id":10`. */
function containsToken(source: string, token: string): boolean {
  for (
    let at = source.indexOf(token);
    at !== -1;
    at = source.indexOf(token, at + 1)
  ) {
    const before = source[at - 1];
    const after = source[at + token.length];
    if (TOKEN_BEFORE.has(before) && TOKEN_AFTER.has(after)) return true;
  }
  return false;
}

/** True when every leaf of the JSON `code` appears in one of the response bodies. */
export function isResponseQuote(
  code: string,
  bodies: readonly string[],
): boolean {
  if (bodies.length === 0) return false;
  const tokens = leafTokens(parseJson(code), []);
  if (tokens.length === 0) return false;
  return bodies.some((body) => {
    const source = minifyJsonText(body);
    return tokens.every((token) => containsToken(source, token));
  });
}
