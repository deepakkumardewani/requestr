import { authHeaderEntry, isAuthHeaderOverridden } from "@/lib/requestHeaders";
import { buildFinalUrl } from "@/lib/utils";
import type { HttpTab } from "@/types";

/**
 * Generates a formatted multi-line curl command from a tab's state.
 */
export function generateCurl(tab: HttpTab, resolvedUrl?: string): string {
  const lines: string[] = [];
  const url = resolvedUrl ?? tab.url;

  // Substitute path params into URL path and append query params
  const finalUrl = buildFinalUrl(url, tab.params);

  lines.push(`curl -X ${tab.method} '${finalUrl}'`);

  // Auth header, unless an enabled header row overrides it (HEADER_ROW_PRECEDENCE)
  const auth = isAuthHeaderOverridden(tab) ? null : authHeaderEntry(tab.auth);
  if (auth) {
    lines.push(`  -H '${auth[0]}: ${auth[1]}'`);
  }

  const enabledHeaders = tab.headers.filter((h) => h.enabled && h.key);
  for (const header of enabledHeaders) {
    lines.push(`  -H '${header.key}: ${header.value}'`);
  }

  // Add body
  if (tab.body.type !== "none" && tab.body.content) {
    const escaped = tab.body.content.replace(/'/g, "'\\''");
    lines.push(`  -d '${escaped}'`);
  } else if (tab.body.type === "form-data" && tab.body.formData) {
    const enabledFields = tab.body.formData.filter((f) => f.enabled && f.key);
    for (const field of enabledFields) {
      lines.push(`  -F '${field.key}=${field.value}'`);
    }
  } else if (tab.body.type === "urlencoded" && tab.body.formData) {
    const enabledFields = tab.body.formData.filter((f) => f.enabled && f.key);
    if (enabledFields.length > 0) {
      const data = enabledFields
        .map(
          (f) => `${encodeURIComponent(f.key)}=${encodeURIComponent(f.value)}`,
        )
        .join("&");
      lines.push(`  --data-urlencode '${data}'`);
    }
  }

  return lines.join(" \\\n");
}
