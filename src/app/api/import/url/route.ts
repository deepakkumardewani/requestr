import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import {
  IMPORT_URL_MAX_BYTES,
  type ImportUrlErrorBody,
  type ImportUrlResponse,
} from "@/lib/importFromUrl";
import { isSameOrigin, TRUSTED_IP_HEADER } from "@/lib/relay/server/guard";
import {
  boundedScope,
  consumeRateLimit,
  getDefaultCounter,
  type RateLimitWindow,
  withMemoryFallback,
} from "@/lib/relay/server/rateLimit";
import {
  type GuardedFetchErrorCode,
  guardedFetchText,
} from "@/lib/server/guardedFetch";

export const runtime = "nodejs";

const IMPORT_URL_RATE_LIMIT: RateLimitWindow = {
  prefix: "import-url:ratelimit:",
  max: 20,
  windowSec: 60,
};
const IP_HASH_CHARS = 32;
const UNKNOWN_IP = "unknown";
/** A URL is short; anything bigger than this is not a real import request. */
const MAX_URL_LENGTH = 2048;

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_BAD_GATEWAY = 502;
const HTTP_GATEWAY_TIMEOUT = 504;

const STATUS_BY_CODE: Readonly<Record<GuardedFetchErrorCode, number>> = {
  INVALID_URL: HTTP_BAD_REQUEST,
  BLOCKED_HOST: HTTP_FORBIDDEN,
  UPSTREAM_HTTP: HTTP_BAD_GATEWAY,
  TOO_LARGE: HTTP_PAYLOAD_TOO_LARGE,
  TIMEOUT: HTTP_GATEWAY_TIMEOUT,
  TOO_MANY_REDIRECTS: HTTP_BAD_GATEWAY,
  NETWORK_ERROR: HTTP_BAD_GATEWAY,
};

function errorResponse(
  status: number,
  body: ImportUrlErrorBody,
): NextResponse<ImportUrlResponse> {
  return NextResponse.json(body, { status });
}

async function isRateLimited(req: Request): Promise<boolean> {
  const ip = req.headers.get(TRUSTED_IP_HEADER)?.trim() || UNKNOWN_IP;
  const hash = createHash("sha256").update(ip).digest("hex");
  const counter = withMemoryFallback(await getDefaultCounter());
  const outcome = await consumeRateLimit(
    boundedScope("ip", hash.slice(0, IP_HASH_CHARS)),
    counter,
    IMPORT_URL_RATE_LIMIT,
  );
  return !outcome.allowed;
}

async function readUrlField(req: Request): Promise<string | null> {
  try {
    const payload: unknown = await req.json();
    if (!payload || typeof payload !== "object" || !("url" in payload)) {
      return null;
    }
    const { url } = payload as { url: unknown };
    if (typeof url !== "string" || !url.trim() || url.length > MAX_URL_LENGTH) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

/** Fetches an API spec server-side (no browser CORS) behind the SSRF guard. */
export async function POST(
  req: Request,
): Promise<NextResponse<ImportUrlResponse>> {
  if (!isSameOrigin(req)) {
    return errorResponse(HTTP_FORBIDDEN, {
      error: "Cross-origin requests are not allowed.",
      code: "FORBIDDEN",
    });
  }
  if (await isRateLimited(req)) {
    return errorResponse(HTTP_TOO_MANY_REQUESTS, {
      error: "Too many imports in a short time. Wait a minute and try again.",
      code: "RATE_LIMITED",
    });
  }

  const url = await readUrlField(req);
  if (!url) {
    return errorResponse(HTTP_BAD_REQUEST, {
      error: "Enter a URL to import from.",
      code: "INVALID_PAYLOAD",
    });
  }

  const result = await guardedFetchText(url, {
    maxBytes: IMPORT_URL_MAX_BYTES,
  });
  if (!result.ok) {
    return errorResponse(STATUS_BY_CODE[result.code], {
      error: result.message,
      code: result.code,
      ...(result.upstreamStatus
        ? { upstreamStatus: result.upstreamStatus }
        : {}),
    });
  }
  return NextResponse.json({ text: result.text, finalUrl: result.finalUrl });
}
