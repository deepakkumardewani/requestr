import type { GuardedFetchErrorCode } from "@/lib/server/guardedFetch";

export const IMPORT_URL_ENDPOINT = "/api/import/url";

/** Largest spec the server will download for a URL import. */
const BYTES_PER_MB = 1024 * 1024;
const IMPORT_URL_MAX_MB = 10;
export const IMPORT_URL_MAX_BYTES = IMPORT_URL_MAX_MB * BYTES_PER_MB;
export const IMPORT_URL_MAX_SIZE_LABEL = `${IMPORT_URL_MAX_MB} MB`;

const HTTP_NOT_FOUND = 404;
const FALLBACK_FILE_NAME = "imported-spec";

export type ImportUrlErrorCode =
  | GuardedFetchErrorCode
  | "INVALID_PAYLOAD"
  | "FORBIDDEN"
  | "RATE_LIMITED";

export type ImportUrlSuccessBody = { text: string; finalUrl: string };
export type ImportUrlErrorBody = {
  error: string;
  code: ImportUrlErrorCode;
  upstreamStatus?: number;
};
export type ImportUrlResponse = ImportUrlSuccessBody | ImportUrlErrorBody;

export type FetchedSpec =
  | { ok: true; text: string; fileName: string }
  | { ok: false; error: string };

export const NOT_A_SPEC_MESSAGE =
  "That URL didn't return a spec we can import. Supported: OpenAPI 3 / Swagger 2, Postman v2.1 and Insomnia v4/v5, as JSON or YAML.";

/** Label shown in the review step: the last path segment, or the host for bare URLs. */
export function fileNameFromUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const lastSegment = url.pathname.split("/").filter(Boolean).pop();
    return lastSegment ? decodeURIComponent(lastSegment) : url.host;
  } catch {
    return FALLBACK_FILE_NAME;
  }
}

function describeError(body: ImportUrlErrorBody): string {
  if (body.code === "UPSTREAM_HTTP" && body.upstreamStatus === HTTP_NOT_FOUND) {
    return "Nothing was found at that URL (404). Check the address and try again.";
  }
  return body.error;
}

function isErrorBody(body: unknown): body is ImportUrlErrorBody {
  return (
    typeof body === "object" &&
    body !== null &&
    typeof (body as ImportUrlErrorBody).error === "string"
  );
}

function isSuccessBody(body: unknown): body is ImportUrlSuccessBody {
  return (
    typeof body === "object" &&
    body !== null &&
    typeof (body as ImportUrlSuccessBody).text === "string" &&
    typeof (body as ImportUrlSuccessBody).finalUrl === "string"
  );
}

/** Asks the server to fetch the URL (no browser CORS, SSRF-guarded) and returns its text. */
export async function fetchSpecFromUrl(
  url: string,
  signal?: AbortSignal,
): Promise<FetchedSpec> {
  const res = await fetch(IMPORT_URL_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: url.trim() }),
    signal,
  });
  const body: unknown = await res.json().catch(() => null);
  if (isErrorBody(body)) return { ok: false, error: describeError(body) };
  if (!res.ok || !isSuccessBody(body)) {
    return {
      ok: false,
      error: `Import failed (HTTP ${res.status}). Try again.`,
    };
  }
  return {
    ok: true,
    text: body.text,
    fileName: fileNameFromUrl(body.finalUrl),
  };
}
