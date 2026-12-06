"use client";

import { useRef } from "react";
import { toast } from "sonner";
import { isTrackingActive, track } from "@/lib/analytics/adapter";
import { shouldSendOnce } from "@/lib/analytics/dedupe";
import { buildRequestSentProps } from "@/lib/analytics/propBuilders";
import { evaluateAllAssertions } from "@/lib/chainAssertions";
import { DEFAULT_REQUEST_TIMEOUT_MS } from "@/lib/constants";
import { incrementFeedbackCounter } from "@/lib/feedback/feedbackState";
import { runGraphQLRequest, runRequest } from "@/lib/requestRunner";
import {
  runPostResponseScript,
  runPreRequestScript,
  scriptConsoleLines,
} from "@/lib/requestScripts";
import {
  resolveGraphQLRequestTemplate,
  resolveHttpRequestTemplate,
} from "@/lib/resolveRequest";
import {
  type ActiveEnvScriptResult,
  runScriptOnActiveEnv,
} from "@/lib/scriptEnv";
import { generateId } from "@/lib/utils";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";
import { useHistoryStore } from "@/stores/useHistoryStore";
import { useResponseStore } from "@/stores/useResponseStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useTabsStore } from "@/stores/useTabsStore";
import type { RequestError } from "@/types";

const FIRST_REQUEST_ONCE_KEY = "first_request_sent";

type SentRequest = {
  method: string;
  protocol: "http" | "graphql";
  status?: number;
  durationMs: number;
};

const FIRST_ERROR_STATUS = 400;

const PRE_SCRIPT_ERROR_TITLE = "Pre-request script error";
const POST_SCRIPT_ERROR_TITLE = "Post-response script error";

/** Script errors and dropped env writes would otherwise only show in the console tab. */
function reportScriptOutcome(
  result: ActiveEnvScriptResult,
  errorTitle: string,
): void {
  if (result.error) {
    toast.error(errorTitle, { description: result.error.message });
  }
  if (result.envWritesDropped) {
    toast.warning("No active environment", {
      description:
        "rq.environment.set() was ignored. Select an environment to save script variables.",
    });
  }
}

/** Local feedback-prompt counter (works with analytics off); 4xx/5xx responses are not successes (R30). */
function countSuccessfulRequest(status: number): void {
  if (status < FIRST_ERROR_STATUS)
    incrementFeedbackCounter("successfulRequests");
}

/** Emits `request_sent` (and `first_request_sent` once per browser) with builder props only. */
function trackRequestSent(sent: SentRequest): void {
  if (!isTrackingActive()) return;
  const props = buildRequestSentProps({ ...sent, source: "manual" });
  track("request_sent", props);
  if (shouldSendOnce(FIRST_REQUEST_ONCE_KEY)) {
    track("first_request_sent", {
      protocol: props.protocol,
      source: props.source,
    });
  }
}

export function useSendRequest(tabId: string) {
  const abortRef = useRef<AbortController | null>(null);

  const { tabs } = useTabsStore();
  const { resolveVariables } = useEnvironmentsStore();
  const {
    setLoading,
    setResponse,
    setError,
    setScriptLogs,
    setAssertionResults,
    setUnresolvedVars,
    loading,
  } = useResponseStore();
  const { addEntry } = useHistoryStore();
  const { sslVerify, followRedirects, globalBaseUrl, globalHeaders } =
    useSettingsStore();

  const tab = tabs.find((t) => t.tabId === tabId);
  const isLoading = loading[tabId] ?? false;

  async function send(force = false) {
    if (!tab) return;
    if (tab.type !== "http" && tab.type !== "graphql") {
      toast.info("Send is not available for this tab type");
      return;
    }
    if (!tab.url.trim()) {
      toast.warning("Enter a URL to send the request");
      return;
    }

    abortRef.current?.abort();
    abortRef.current = new AbortController();

    setLoading(tabId, true);

    const startedAt = Date.now();
    const protocol = tab.type;
    const method = tab.type === "http" ? tab.method : "POST";
    const allLogs: string[] = [];

    try {
      if (tab.type === "graphql") {
        // Use resolveGraphQLRequestTemplate to resolve variables
        const { resolvedRequest, unresolvedVars } =
          resolveGraphQLRequestTemplate(
            {
              url: tab.url,
              headers: tab.headers,
              query: tab.query,
              auth: tab.auth,
              globalHeaders,
              globalBaseUrl,
            },
            resolveVariables,
          );

        const query = resolvedRequest.query.trim();
        if (!query) {
          toast.warning("Enter a GraphQL query");
          setLoading(tabId, false);
          return;
        }

        // Check for unresolved {{variable}} placeholders before dispatching
        if (!force) {
          if (unresolvedVars.length > 0) {
            setUnresolvedVars(tabId, unresolvedVars);
            setLoading(tabId, false);
            return;
          }
        }
        setUnresolvedVars(tabId, []);

        const effectiveSslVerify =
          tab.sslVerify !== undefined ? tab.sslVerify : sslVerify;
        const effectiveFollowRedirects =
          tab.followRedirects !== undefined
            ? tab.followRedirects
            : followRedirects;

        const response = await runGraphQLRequest(
          {
            url: resolvedRequest.url,
            headers: resolvedRequest.headers,
            auth: resolvedRequest.auth,
            query,
            variablesJson: resolveVariables(tab.variables),
            operationName: resolveVariables(tab.operationName),
            sslVerify: effectiveSslVerify,
            followRedirects: effectiveFollowRedirects,
            timeoutMs:
              tab.timeoutMs !== undefined
                ? tab.timeoutMs
                : DEFAULT_REQUEST_TIMEOUT_MS,
          },
          abortRef.current.signal,
        );

        setResponse(tabId, response);
        countSuccessfulRequest(response.status);
        trackRequestSent({
          method,
          protocol,
          status: response.status,
          durationMs: response.duration,
        });
        return;
      }

      // ── Pre-request script (sees tab URL/headers only, not globals) ─────────
      const pre = runPreRequestScript({
        script: tab.preScript,
        request: {
          url: tab.url,
          headers: tab.headers,
          body: tab.body,
          method: tab.method,
        },
        resolve: resolveVariables,
        run: runScriptOnActiveEnv,
      });
      if (pre.result) {
        allLogs.push(...scriptConsoleLines(pre.result));
        reportScriptOutcome(pre.result, PRE_SCRIPT_ERROR_TITLE);
      }
      const {
        url: effectiveUrl,
        headers: effectiveHeaders,
        body: effectiveBody,
      } = pre.fields;

      // Always resolve with the live store: params, global headers and auth were
      // never pre-resolved, and a pre-script may have just set a `{{VAR}}`.
      const {
        resolvedRequest: finalResolved,
        unresolvedVars: finalUnresolved,
      } = resolveHttpRequestTemplate(
        {
          url: effectiveUrl,
          headers: effectiveHeaders,
          params: tab.params,
          body: effectiveBody,
          auth: tab.auth,
          globalHeaders,
          globalBaseUrl,
        },
        resolveVariables,
      );

      // Check for unresolved {{variable}} placeholders before dispatching
      if (!force) {
        if (finalUnresolved.length > 0) {
          setUnresolvedVars(tabId, finalUnresolved);
          setLoading(tabId, false);
          return;
        }
      }
      setUnresolvedVars(tabId, []);

      const finalUrl = finalResolved.url;
      const mergedHeaders = finalResolved.headers;

      const effectiveSslVerify =
        tab.sslVerify !== undefined ? tab.sslVerify : sslVerify;
      const effectiveFollowRedirects =
        tab.followRedirects !== undefined
          ? tab.followRedirects
          : followRedirects;

      const response = await runRequest(
        {
          method: tab.method,
          url: finalUrl,
          headers: mergedHeaders,
          body: finalResolved.body,
          auth: finalResolved.auth,
          sslVerify: effectiveSslVerify,
          followRedirects: effectiveFollowRedirects,
          timeoutMs:
            tab.timeoutMs !== undefined
              ? tab.timeoutMs
              : DEFAULT_REQUEST_TIMEOUT_MS,
        },
        abortRef.current.signal,
      );

      setResponse(tabId, response);
      countSuccessfulRequest(response.status);
      trackRequestSent({
        method,
        protocol,
        status: response.status,
        durationMs: response.duration,
      });

      // Evaluate no-code assertions if any are defined
      if (tab.assertions && tab.assertions.length > 0) {
        const results = evaluateAllAssertions(tab.assertions, response);
        setAssertionResults(tabId, results);
      }

      // ── Post-response script ───────────────────────────────────────────────
      const postResult = runPostResponseScript({
        script: tab.postScript,
        response,
        run: runScriptOnActiveEnv,
      });
      if (postResult) {
        allLogs.push(...scriptConsoleLines(postResult));
        reportScriptOutcome(postResult, POST_SCRIPT_ERROR_TITLE);
      }

      addEntry({
        id: generateId(),
        method: tab.method,
        url: finalUrl,
        status: response.status,
        duration: response.duration,
        size: response.size,
        timestamp: response.timestamp,
        request: tab,
        response,
      });
    } catch (err) {
      const requestError = err as RequestError;
      setError(tabId, requestError);
      trackRequestSent({
        method,
        protocol,
        durationMs: Date.now() - startedAt,
      });
      toast.error(`Request failed: ${requestError.message}`, {
        description: requestError.cause,
      });
    } finally {
      setScriptLogs(tabId, allLogs);
    }
  }

  function cancel() {
    abortRef.current?.abort();
    setLoading(tabId, false);
  }

  function sendForce() {
    return send(true);
  }

  return { send, sendForce, cancel, isLoading };
}
