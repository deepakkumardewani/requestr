/**
 * Prompt text for the seven one-shot AI actions served by `/api/ai`. Shared so
 * the actions and Relay draw on one source of truth (AC-20). Wording is kept
 * verbatim from the original route.
 */

export type ResponseSnapshot = {
  status?: number;
  headers?: Record<string, string>;
  bodySnippet?: string;
};

export type WriteScriptInput = {
  scriptType?: "pre" | "post";
  description?: string;
  context?: Record<string, unknown>;
};

export type ExplainErrorInput = {
  status?: number;
  bodySnippet?: string;
  contentType?: string;
};

export type GenerateBodyInput = {
  description?: string;
  bodyType?: string;
  url?: string;
  method?: string;
};

export type SuggestJsonpathInput = {
  description?: string;
  bodySnippet?: string;
};

export type SuggestHeadersInput = {
  url?: string;
  method?: string;
  bodyType?: string;
  existingKeys?: string[];
};

export function suggestAssertionsPrompt({
  status,
  headers,
  bodySnippet,
}: ResponseSnapshot): string {
  return `Generate meaningful HTTP response assertions based on this response:
Status: ${status ?? "unknown"}
Headers: ${JSON.stringify(headers ?? {})}
Body (first 2000 chars): ${bodySnippet ?? ""}

Return 2-5 specific, useful assertions. Prefer JSONPath assertions for response body fields.`;
}

/**
 * The script API exactly as `runScript` exposes it. Shared by the write-script
 * action and Relay's script tool so the model is never left to guess one.
 */
export const PRE_SCRIPT_API = `- rq.request.method (read-only string)
- rq.request.url.get() / rq.request.url.set(url)
- rq.request.headers.get(name) / .set(name, value) / .delete(name)
- rq.request.body.get() / rq.request.body.set(text)`;

export const POST_SCRIPT_API = `- rq.response.status (number), rq.response.statusText
- rq.response.headers.get(name) (case-insensitive)
- rq.response.text() (raw body), rq.response.json() (parsed body)`;

export const ENV_SCRIPT_API = `- rq.environment.get("KEY") returns the active environment's value ("" if unset)
- rq.environment.set("KEY", value) saves to the active environment`;

export const SCRIPT_RULES = `- Use only the rq API above. There is no \`pm\`, \`res\`, \`response\` or \`environment\` global
- Scripts run synchronously: no await, fetch or timers`;

export function writeScriptPrompt({
  scriptType,
  description,
  context,
}: WriteScriptInput): string {
  return `Write a JavaScript ${scriptType === "pre" ? "pre-request" : "post-response"} script for an API testing tool.

Description: ${description ?? ""}
Context: ${JSON.stringify(context ?? {})}

Script API (the only globals available are \`rq\` and \`console\`):
${scriptType === "pre" ? PRE_SCRIPT_API : POST_SCRIPT_API}
${ENV_SCRIPT_API}

Requirements:
${SCRIPT_RULES}
- Return only valid JavaScript code, no markdown fences
- Keep it concise and focused on the described task`;
}

export function explainErrorPrompt({
  status,
  bodySnippet,
  contentType,
}: ExplainErrorInput): string {
  return `Explain this HTTP error response to an API developer in 2-3 sentences. Be specific and actionable.

Status: ${status ?? "unknown"}
Content-Type: ${contentType ?? "unknown"}
Response body (first 2000 chars): ${bodySnippet ?? ""}

Focus on: what likely caused it, and how to fix it.`;
}

export function generateBodyPrompt({
  description,
  bodyType,
  url,
  method,
}: GenerateBodyInput): string {
  return `Generate a realistic ${bodyType ?? "json"} request body for this API call.

Method: ${method ?? "POST"}
URL: ${url ?? ""}
Description: ${description ?? ""}

Return only the raw body content (no markdown fences, no explanations). For JSON, return valid JSON.`;
}

/** Stand in for the description when Open in Relay is used before the user typed one. */
export const JSONPATH_DEFAULT_DESCRIPTION =
  "the value I want to extract from this response";
export const GENERATE_BODY_DEFAULT_DESCRIPTION =
  "a realistic body for my current request";
export const WRITE_SCRIPT_DEFAULT_DESCRIPTION =
  "a script for my current request";

export function suggestJsonpathPrompt({
  description,
  bodySnippet,
}: SuggestJsonpathInput): string {
  return `Generate a JSONPath expression for: "${description ?? ""}"

JSON body (first 2000 chars):
${bodySnippet ?? ""}

Return only the JSONPath expression (e.g. $.data.users[0].email), nothing else.`;
}

export function summarizeResponsePrompt({
  status,
  headers,
  bodySnippet,
}: ResponseSnapshot): string {
  return `Summarize this HTTP API response for a developer in 2-4 sentences.

Status: ${status ?? "unknown"}
Headers: ${JSON.stringify(headers ?? {})}
Body (first 2000 chars): ${bodySnippet ?? ""}

Be specific: mention key fields, data counts, status meaning, and any anomalies.`;
}

export function suggestHeadersPrompt({
  url,
  method,
  bodyType,
  existingKeys,
}: SuggestHeadersInput): string {
  return `Suggest appropriate HTTP request headers for this API call.

Method: ${method ?? "GET"}
URL: ${url ?? ""}
Body type: ${bodyType ?? "none"}
Already present headers: ${JSON.stringify(existingKeys ?? [])}

Return 2-5 headers that are missing but useful. Do not repeat headers already present (case-insensitive).`;
}

export const ACTION_PROMPTS = {
  "suggest-assertions": suggestAssertionsPrompt,
  "write-script": writeScriptPrompt,
  "explain-error": explainErrorPrompt,
  "generate-body": generateBodyPrompt,
  "suggest-jsonpath": suggestJsonpathPrompt,
  "summarize-response": summarizeResponsePrompt,
  "suggest-headers": suggestHeadersPrompt,
} as const;

export type ActionName = keyof typeof ACTION_PROMPTS;
