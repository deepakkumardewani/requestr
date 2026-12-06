/**
 * Local `$ref` resolution and example synthesis for OpenAPI 3 / Swagger 2
 * documents. Only same-document pointers (`#/...`) are followed: an importer
 * must never fetch remote refs on the user's behalf.
 */

type JsonRecord = Record<string, unknown>;

const LOCAL_REF_PREFIX = "#/";
/** Bounds chained refs and nested schemas so self-referencing specs terminate. */
const MAX_REF_HOPS = 16;
const MAX_SCHEMA_DEPTH = 6;

export function isRecord(x: unknown): x is JsonRecord {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** RFC 6901: `~1` encodes `/` and `~0` encodes `~` inside a pointer segment. */
function decodePointerSegment(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

function lookupPointer(doc: JsonRecord, ref: string): unknown {
  const segments = ref.slice(LOCAL_REF_PREFIX.length).split("/");
  let current: unknown = doc;
  for (const segment of segments) {
    if (!isRecord(current)) return undefined;
    current = current[decodePointerSegment(segment)];
  }
  return current;
}

/**
 * Follows local `$ref`s until a concrete node is reached. Returns `undefined`
 * for remote, missing or cyclic refs, so callers treat them as absent.
 */
export function resolveRef(doc: JsonRecord, node: unknown): unknown {
  let current = node;
  for (let hop = 0; hop < MAX_REF_HOPS; hop++) {
    if (!isRecord(current) || typeof current.$ref !== "string") return current;
    if (!current.$ref.startsWith(LOCAL_REF_PREFIX)) return undefined;
    current = lookupPointer(doc, current.$ref);
  }
  return undefined;
}

function objectExample(
  doc: JsonRecord,
  schema: JsonRecord,
  depth: number,
): JsonRecord | undefined {
  const out: JsonRecord = {};
  const parts = Array.isArray(schema.allOf) ? schema.allOf : [];
  for (const part of parts) {
    const merged = exampleFromSchema(doc, part, depth + 1);
    if (isRecord(merged)) Object.assign(out, merged);
  }
  const properties = isRecord(schema.properties) ? schema.properties : {};
  for (const [key, propSchema] of Object.entries(properties)) {
    const value = exampleFromSchema(doc, propSchema, depth + 1);
    if (value !== undefined) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Builds an example value for a schema: its own `example`/`default` first,
 * otherwise an object assembled from property examples, or a one-item array.
 * Properties with no example or default are skipped rather than invented.
 */
export function exampleFromSchema(
  doc: JsonRecord,
  schemaNode: unknown,
  depth = 0,
): unknown {
  if (depth > MAX_SCHEMA_DEPTH) return undefined;
  const schema = resolveRef(doc, schemaNode);
  if (!isRecord(schema)) return undefined;
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (schema.type === "array") {
    const item = exampleFromSchema(doc, schema.items, depth + 1);
    return item === undefined ? undefined : [item];
  }
  return objectExample(doc, schema, depth);
}
