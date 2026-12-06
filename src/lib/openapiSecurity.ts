/**
 * Maps OpenAPI 3 `securitySchemes` / Swagger 2 `securityDefinitions` onto the
 * request auth tab. Credentials are never imported: each auth field is an env
 * `{{VAR}}` placeholder the user (or a login post-script) fills in.
 */
import { isRecord, resolveRef } from "@/lib/openapiSchema";
import type { AuthConfig } from "@/types";

type JsonRecord = Record<string, unknown>;

/** Same name the Relay prompt teaches for login post-scripts, so imported auth works after login. */
export const IMPORTED_BEARER_TOKEN = "{{ACCESS_TOKEN}}";
export const IMPORTED_BASIC_USERNAME = "{{USERNAME}}";
export const IMPORTED_BASIC_PASSWORD = "{{PASSWORD}}";
export const IMPORTED_API_KEY = "{{API_KEY}}";

const NO_AUTH: AuthConfig = { type: "none" };

function securitySchemes(doc: JsonRecord): JsonRecord {
  const components = isRecord(doc.components) ? doc.components : {};
  if (isRecord(components.securitySchemes)) return components.securitySchemes;
  return isRecord(doc.securityDefinitions) ? doc.securityDefinitions : {};
}

function apiKeyAuth(scheme: JsonRecord): AuthConfig | null {
  const name = typeof scheme.name === "string" ? scheme.name : "";
  // Cookie keys have no auth-tab equivalent; skip so another alternative can apply.
  if (!name || (scheme.in !== "header" && scheme.in !== "query")) return null;
  return {
    type: "api-key",
    key: name,
    value: IMPORTED_API_KEY,
    addTo: scheme.in,
  };
}

/** One scheme object to an auth config, or null when the auth tab cannot express it. */
export function schemeToAuth(scheme: unknown): AuthConfig | null {
  if (!isRecord(scheme)) return null;
  const httpScheme = String(scheme.scheme ?? "").toLowerCase();
  const isBasic =
    scheme.type === "basic" ||
    (scheme.type === "http" && httpScheme === "basic");
  if (isBasic) {
    return {
      type: "basic",
      username: IMPORTED_BASIC_USERNAME,
      password: IMPORTED_BASIC_PASSWORD,
    };
  }
  const isBearer =
    (scheme.type === "http" && httpScheme === "bearer") ||
    scheme.type === "oauth2" ||
    scheme.type === "openIdConnect";
  if (isBearer) return { type: "bearer", token: IMPORTED_BEARER_TOKEN };
  return scheme.type === "apiKey" ? apiKeyAuth(scheme) : null;
}

/**
 * Rule: the operation's `security` wins over the document's; `security: []`
 * (or none declared) means no auth. Requirements are alternatives, so the first
 * scheme the auth tab can express is used.
 */
export function authForOperation(
  doc: JsonRecord,
  operation: JsonRecord,
): AuthConfig {
  const requirements = operation.security ?? doc.security;
  if (!Array.isArray(requirements)) return NO_AUTH;
  const schemes = securitySchemes(doc);
  for (const requirement of requirements) {
    if (!isRecord(requirement)) continue;
    for (const schemeName of Object.keys(requirement)) {
      const auth = schemeToAuth(resolveRef(doc, schemes[schemeName]));
      if (auth) return auth;
    }
  }
  return NO_AUTH;
}
