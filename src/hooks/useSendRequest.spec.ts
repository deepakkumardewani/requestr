/** @vitest-environment happy-dom */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FEEDBACK_STATE_STORAGE_KEY,
  readFeedbackState,
} from "@/lib/feedback/feedbackState";
import { safeStorage } from "@/lib/analytics/dedupe";
import { resolveHttpRequestTemplate } from "@/lib/resolveRequest";
import {
  type ActiveEnvScriptResult,
  runScriptOnActiveEnv,
} from "@/lib/scriptEnv";
import type { ScriptRequestContext } from "@/lib/scriptRunner";
import * as utils from "@/lib/utils";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";
import { useHistoryStore } from "@/stores/useHistoryStore";
import { useResponseStore } from "@/stores/useResponseStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useTabsStore } from "@/stores/useTabsStore";
import type {
  GraphQLTab,
  HttpTab,
  RequestError,
  ResponseData,
  SocketIOTab,
  WebSocketTab,
} from "@/types";
import { useSendRequest } from "./useSendRequest";

const mocks = vi.hoisted(() => ({
  runRequest: vi.fn(),
  runGraphQLRequest: vi.fn(),
}));

vi.mock("@/lib/requestRunner", () => ({
  runRequest: mocks.runRequest,
  runGraphQLRequest: mocks.runGraphQLRequest,
}));

vi.mock("@/lib/resolveRequest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/resolveRequest")>();
  return {
    ...actual,
    resolveHttpRequestTemplate: vi.fn(actual.resolveHttpRequestTemplate),
  };
});

// Real executor by default; individual tests stub a result with mockReturnValueOnce.
vi.mock("@/lib/scriptEnv", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scriptEnv")>();
  return {
    ...actual,
    runScriptOnActiveEnv: vi.fn(actual.runScriptOnActiveEnv),
  };
});

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/lib/idb", () => ({
  getDB: vi.fn(() => null),
}));

import { toast } from "sonner";

function sampleResponse(overrides: Partial<ResponseData> = {}): ResponseData {
  return {
    status: 200,
    statusText: "OK",
    headers: {},
    body: "{}",
    duration: 42,
    size: 10,
    url: "https://example.com/final",
    method: "GET",
    timestamp: 1000,
    ...overrides,
  };
}

const runScriptMock = vi.mocked(runScriptOnActiveEnv);

function scriptResult(
  overrides: Partial<ActiveEnvScriptResult> = {},
): ActiveEnvScriptResult {
  return { logs: [], envWrites: [], envWritesDropped: false, ...overrides };
}

function scriptRequest(
  overrides: Partial<ScriptRequestContext> = {},
): ScriptRequestContext {
  return {
    url: "https://example.com/path",
    method: "GET",
    headers: [],
    body: { type: "json", content: "{}" },
    ...overrides,
  };
}

function httpTab(tabId: string, overrides: Partial<HttpTab> = {}): HttpTab {
  return {
    tabId,
    requestId: null,
    name: "Req",
    isDirty: false,
    type: "http",
    url: "https://example.com/path",
    method: "GET",
    headers: [],
    params: [],
    auth: { type: "none" },
    body: { type: "json", content: "{}" },
    preScript: "",
    postScript: "",
    ...overrides,
  };
}

function gqlTab(
  tabId: string,
  overrides: Partial<GraphQLTab> = {},
): GraphQLTab {
  return {
    tabId,
    requestId: null,
    name: "GQL",
    isDirty: false,
    type: "graphql",
    url: "https://example.com/graphql",
    headers: [],
    query: "{ ping }",
    variables: "{}",
    operationName: "",
    auth: { type: "none" },
    ...overrides,
  };
}

function wsTab(tabId: string): WebSocketTab {
  return {
    tabId,
    requestId: null,
    name: "WS",
    isDirty: false,
    type: "websocket",
    url: "wss://example.com",
    headers: [],
    messageLog: [],
  };
}

function socketIoTab(tabId: string): SocketIOTab {
  return {
    tabId,
    requestId: null,
    name: "IO",
    isDirty: false,
    type: "socketio",
    url: "http://example.com",
    headers: [],
    messageLog: [],
  };
}

function resetAllStores() {
  useTabsStore.setState({ tabs: [], activeTabId: null });
  useEnvironmentsStore.setState({ environments: [], activeEnvId: null });
  useResponseStore.setState({
    responses: {},
    loading: {},
    errors: {},
    scriptLogs: {},
  });
  useHistoryStore.setState({ entries: [] });
  useSettingsStore.setState({
    theme: "dark",
    proxyUrl: "",
    sslVerify: true,
    followRedirects: true,
    showHealthMonitor: true,
    showCodeGen: true,
    codeGenLang: "cURL",
    autoExpandExplainer: true,
    hydrated: false,
  });
}

describe("useSendRequest", () => {
  beforeEach(() => {
    resetAllStores();
    vi.clearAllMocks();
    mocks.runRequest.mockResolvedValue(sampleResponse());
    mocks.runGraphQLRequest.mockResolvedValue(
      sampleResponse({ method: "POST" }),
    );
    vi.spyOn(utils, "generateId").mockReturnValue("hist-entry-id");
  });

  it("returns early without toast when tab id is missing", async () => {
    const { result } = renderHook(() => useSendRequest("ghost"));
    await act(async () => {
      await result.current.send();
    });
    expect(toast.info).not.toHaveBeenCalled();
    expect(mocks.runRequest).not.toHaveBeenCalled();
  });

  it("shows info toast when tab type cannot send", async () => {
    useTabsStore.setState({
      tabs: [wsTab("ws1")],
      activeTabId: "ws1",
    });
    const { result } = renderHook(() => useSendRequest("ws1"));
    await act(async () => {
      await result.current.send();
    });
    expect(toast.info).toHaveBeenCalledWith(
      "Send is not available for this tab type",
    );
    expect(mocks.runRequest).not.toHaveBeenCalled();
  });

  it("shows info for socket.io tab type", async () => {
    useTabsStore.setState({
      tabs: [socketIoTab("io1")],
      activeTabId: "io1",
    });
    const { result } = renderHook(() => useSendRequest("io1"));
    await act(async () => {
      await result.current.send();
    });
    expect(toast.info).toHaveBeenCalledWith(
      "Send is not available for this tab type",
    );
  });

  it("warns when HTTP URL is blank", async () => {
    useTabsStore.setState({
      tabs: [httpTab("t1", { url: "   " })],
      activeTabId: "t1",
    });
    const { result } = renderHook(() => useSendRequest("t1"));
    await act(async () => {
      await result.current.send();
    });
    expect(toast.warning).toHaveBeenCalledWith(
      "Enter a URL to send the request",
    );
    expect(mocks.runRequest).not.toHaveBeenCalled();
  });

  it("warns when GraphQL query resolves empty", async () => {
    useTabsStore.setState({
      tabs: [gqlTab("g1", { query: "   " })],
      activeTabId: "g1",
    });
    const { result } = renderHook(() => useSendRequest("g1"));
    await act(async () => {
      await result.current.send();
    });
    expect(toast.warning).toHaveBeenCalledWith("Enter a GraphQL query");
    expect(useResponseStore.getState().loading["g1"]).toBe(false);
    expect(mocks.runGraphQLRequest).not.toHaveBeenCalled();
  });

  it("runs GraphQL request and stores response without history entry", async () => {
    const gqlResponse = sampleResponse({ status: 201, body: "[]" });
    mocks.runGraphQLRequest.mockResolvedValueOnce(gqlResponse);
    useTabsStore.setState({
      tabs: [gqlTab("g2")],
      activeTabId: "g2",
    });
    const { result } = renderHook(() => useSendRequest("g2"));
    await act(async () => {
      await result.current.send();
    });
    expect(mocks.runGraphQLRequest).toHaveBeenCalledTimes(1);
    expect(useResponseStore.getState().responses["g2"]).toEqual(gqlResponse);
    expect(useHistoryStore.getState().entries).toHaveLength(0);
    expect(runScriptMock).not.toHaveBeenCalled();
  });

  it("resolves the HTTP request template exactly once per send", async () => {
    useTabsStore.setState({ tabs: [httpTab("h1")], activeTabId: "h1" });
    const { result } = renderHook(() => useSendRequest("h1"));
    await act(async () => {
      await result.current.send();
    });
    expect(resolveHttpRequestTemplate).toHaveBeenCalledTimes(1);
  });

  it("runs HTTP GET and logs history", async () => {
    const res = sampleResponse({ url: "https://example.com/path" });
    mocks.runRequest.mockResolvedValueOnce(res);
    useTabsStore.setState({
      tabs: [httpTab("h1")],
      activeTabId: "h1",
    });
    const { result } = renderHook(() => useSendRequest("h1"));
    await act(async () => {
      await result.current.send();
    });
    expect(mocks.runRequest).toHaveBeenCalledTimes(1);
    expect(useResponseStore.getState().responses["h1"]).toEqual(res);
    const entries = useHistoryStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.id).toBe("hist-entry-id");
    expect(entries[0]?.method).toBe("GET");
    expect(entries[0]?.status).toBe(res.status);
  });

  it("runs pre-script overrides and merges logs", async () => {
    runScriptMock.mockReturnValueOnce(
      scriptResult({
        logs: ["pre"],
        request: scriptRequest({ url: "https://override.example" }),
      }),
    );
    runScriptMock.mockReturnValueOnce(
      scriptResult({
        logs: ["post"],
        error: { phase: "post", message: "pe" },
      }),
    );
    const res = sampleResponse();
    mocks.runRequest.mockResolvedValueOnce(res);
    useTabsStore.setState({
      tabs: [
        httpTab("p1", {
          preScript: "rq.request.url.set('x')",
          postScript: "// x",
        }),
      ],
      activeTabId: "p1",
    });
    const { result } = renderHook(() => useSendRequest("p1"));
    await act(async () => {
      await result.current.send();
    });
    expect(mocks.runRequest.mock.calls[0]?.[0]?.url).toContain(
      "override.example",
    );
    expect(toast.error).toHaveBeenCalledWith("Post-response script error", {
      description: "pe",
    });
    expect(useResponseStore.getState().scriptLogs["p1"]).toEqual([
      "pre",
      "post",
      "[error] pe",
    ]);
  });

  it("applies pre-script header and body overrides", async () => {
    runScriptMock.mockReturnValueOnce(
      scriptResult({
        request: scriptRequest({
          headers: [
            { id: "h1", key: "X-Override", value: "yes", enabled: true },
          ],
          body: { type: "text", content: "overridden-body" },
        }),
      }),
    );
    const res = sampleResponse();
    mocks.runRequest.mockResolvedValueOnce(res);
    useTabsStore.setState({
      tabs: [httpTab("ov1", { preScript: "// override" })],
      activeTabId: "ov1",
    });
    const { result } = renderHook(() => useSendRequest("ov1"));
    await act(async () => {
      await result.current.send();
    });
    const call = mocks.runRequest.mock.calls[0]?.[0];
    expect(call?.headers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "X-Override", value: "yes" }),
      ]),
    );
    expect(call?.body).toEqual({ type: "text", content: "overridden-body" });
  });

  it("surfaces pre-script errors via toast but continues request", async () => {
    runScriptMock.mockReturnValueOnce(
      scriptResult({
        error: { phase: "pre", message: "pre-fail" },
        request: scriptRequest(),
      }),
    );
    const res = sampleResponse();
    mocks.runRequest.mockResolvedValueOnce(res);
    useTabsStore.setState({
      tabs: [httpTab("e1", { preScript: "// bad" })],
      activeTabId: "e1",
    });
    const { result } = renderHook(() => useSendRequest("e1"));
    await act(async () => {
      await result.current.send();
    });
    expect(toast.error).toHaveBeenCalledWith("Pre-request script error", {
      description: "pre-fail",
    });
    expect(mocks.runRequest).toHaveBeenCalled();
  });

  it("post script rq.environment.set reaches the active env and the next send's {{VAR}}", async () => {
    useEnvironmentsStore.setState({
      environments: [
        {
          id: "dev",
          name: "Dev",
          variables: [],
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      activeEnvId: "dev",
    });
    mocks.runRequest.mockResolvedValueOnce(
      sampleResponse({ body: '{"accessToken":"tok-1"}' }),
    );
    useTabsStore.setState({
      tabs: [
        httpTab("env1", {
          postScript:
            'const d = rq.response.json(); rq.environment.set("ACCESS_TOKEN", d.accessToken);',
          headers: [
            {
              id: "a",
              key: "Authorization",
              value: "Bearer {{ACCESS_TOKEN}}",
              enabled: true,
            },
          ],
        }),
      ],
      activeTabId: "env1",
    });
    const { result } = renderHook(() => useSendRequest("env1"));
    await act(async () => {
      await result.current.send(true);
    });
    expect(useEnvironmentsStore.getState().getVariable("ACCESS_TOKEN")).toBe(
      "tok-1",
    );

    await act(async () => {
      await result.current.send();
    });
    const second = mocks.runRequest.mock.calls[1]?.[0];
    expect(second?.headers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: "Bearer tok-1" }),
      ]),
    );
  });

  it("post script token reaches the next send's Auth-tab Bearer token", async () => {
    useEnvironmentsStore.setState({
      environments: [
        { id: "dev", name: "Dev", variables: [], createdAt: 0, updatedAt: 0 },
      ],
      activeEnvId: "dev",
    });
    mocks.runRequest.mockResolvedValueOnce(
      sampleResponse({ body: '{"accessToken":"tok-2"}' }),
    );
    useTabsStore.setState({
      tabs: [
        httpTab("auth1", {
          postScript:
            'rq.environment.set("ACCESS_TOKEN", rq.response.json().accessToken);',
          auth: { type: "bearer", token: "{{ACCESS_TOKEN}}" },
        }),
      ],
      activeTabId: "auth1",
    });
    const { result } = renderHook(() => useSendRequest("auth1"));
    await act(async () => {
      await result.current.send(true);
    });
    await act(async () => {
      await result.current.send();
    });
    expect(mocks.runRequest.mock.calls[1]?.[0]?.auth).toEqual({
      type: "bearer",
      token: "tok-2",
    });
  });

  it("blocks HTTP send when the Auth-tab token has an unresolved {{variable}}", async () => {
    useTabsStore.setState({
      tabs: [
        httpTab("auth2", {
          auth: { type: "bearer", token: "{{MISSING_TOKEN}}" },
        }),
      ],
      activeTabId: "auth2",
    });
    const { result } = renderHook(() => useSendRequest("auth2"));
    await act(async () => {
      await result.current.send();
    });
    expect(mocks.runRequest).not.toHaveBeenCalled();
    expect(useResponseStore.getState().unresolvedVars.auth2).toEqual([
      "MISSING_TOKEN",
    ]);
  });

  it("resolves a {{VAR}} the pre-script sets in the same send", async () => {
    useEnvironmentsStore.setState({
      environments: [
        { id: "dev", name: "Dev", variables: [], createdAt: 0, updatedAt: 0 },
      ],
      activeEnvId: "dev",
    });
    useTabsStore.setState({
      tabs: [
        httpTab("same1", {
          url: "https://example.com/{{SEG}}",
          preScript: 'rq.environment.set("SEG", "users");',
        }),
      ],
      activeTabId: "same1",
    });
    const { result } = renderHook(() => useSendRequest("same1"));
    await act(async () => {
      await result.current.send();
    });
    expect(mocks.runRequest.mock.calls[0]?.[0]?.url).toBe(
      "https://example.com/users",
    );
  });

  it("warns when a script sets variables with no active environment", async () => {
    useTabsStore.setState({
      tabs: [httpTab("noenv", { postScript: 'rq.environment.set("A", "1");' })],
      activeTabId: "noenv",
    });
    const { result } = renderHook(() => useSendRequest("noenv"));
    await act(async () => {
      await result.current.send();
    });
    expect(toast.warning).toHaveBeenCalledWith(
      "No active environment",
      expect.objectContaining({ description: expect.any(String) }),
    );
    expect(useResponseStore.getState().scriptLogs["noenv"]).toEqual([
      "[warn] No active environment — rq.environment.set ignored for: A",
    ]);
  });

  it("surfaces the rq hint for a mistaken global in the error toast", async () => {
    useTabsStore.setState({
      tabs: [httpTab("hint1", { postScript: "res.json();" })],
      activeTabId: "hint1",
    });
    const { result } = renderHook(() => useSendRequest("hint1"));
    await act(async () => {
      await result.current.send();
    });
    expect(toast.error).toHaveBeenCalledWith("Post-response script error", {
      description: "`res` is not defined — use `rq.response`",
    });
    expect(useResponseStore.getState().scriptLogs["hint1"]).toEqual([
      "[error] `res` is not defined — use `rq.response`",
    ]);
  });

  it("handles request failure", async () => {
    const err: RequestError = {
      type: "network",
      message: "offline",
      cause: "dns",
    };
    mocks.runRequest.mockRejectedValueOnce(err);
    useTabsStore.setState({
      tabs: [httpTab("err")],
      activeTabId: "err",
    });
    const { result } = renderHook(() => useSendRequest("err"));
    await act(async () => {
      await result.current.send();
    });
    expect(useResponseStore.getState().errors["err"]).toEqual(err);
    expect(toast.error).toHaveBeenCalledWith("Request failed: offline", {
      description: "dns",
    });
  });

  it("cancel clears loading flag", () => {
    useTabsStore.setState({
      tabs: [httpTab("c1")],
      activeTabId: "c1",
    });
    useResponseStore.getState().setLoading("c1", true);
    const { result } = renderHook(() => useSendRequest("c1"));
    act(() => {
      result.current.cancel();
    });
    expect(useResponseStore.getState().loading["c1"]).toBe(false);
  });

  it("exposes loading state from response store", () => {
    useTabsStore.setState({
      tabs: [httpTab("l1")],
      activeTabId: "l1",
    });
    useResponseStore.getState().setLoading("l1", true);
    const { result } = renderHook(() => useSendRequest("l1"));
    expect(result.current.isLoading).toBe(true);
  });

  it("blocks HTTP send when unresolved {{variable}} placeholders remain", async () => {
    useTabsStore.setState({
      tabs: [httpTab("uv1", { url: "https://example.com/{{missingVar}}" })],
      activeTabId: "uv1",
    });
    const { result } = renderHook(() => useSendRequest("uv1"));
    await act(async () => {
      await result.current.send();
    });
    expect(mocks.runRequest).not.toHaveBeenCalled();
    expect(useResponseStore.getState().loading["uv1"]).toBe(false);
  });

  it("bypasses the unresolved-variable guard for HTTP when force=true (sendForce)", async () => {
    const res = sampleResponse();
    mocks.runRequest.mockResolvedValueOnce(res);
    useTabsStore.setState({
      tabs: [httpTab("uv2", { url: "https://example.com/{{missingVar}}" })],
      activeTabId: "uv2",
    });
    const { result } = renderHook(() => useSendRequest("uv2"));
    await act(async () => {
      await result.current.sendForce();
    });
    expect(mocks.runRequest).toHaveBeenCalledTimes(1);
    expect(useResponseStore.getState().responses["uv2"]).toEqual(res);
  });

  it("blocks GraphQL send when unresolved {{variable}} placeholders remain in headers", async () => {
    useTabsStore.setState({
      tabs: [
        gqlTab("uvg1", {
          headers: [
            {
              id: "h1",
              key: "X-Token",
              value: "{{missingToken}}",
              enabled: true,
            },
          ],
        }),
      ],
      activeTabId: "uvg1",
    });
    const { result } = renderHook(() => useSendRequest("uvg1"));
    await act(async () => {
      await result.current.send();
    });
    expect(mocks.runGraphQLRequest).not.toHaveBeenCalled();
    expect(useResponseStore.getState().loading["uvg1"]).toBe(false);
  });

  it("evaluates no-code assertions on the response when the tab defines them", async () => {
    const res = sampleResponse({ status: 200, body: '{"ok":true}' });
    mocks.runRequest.mockResolvedValueOnce(res);
    useTabsStore.setState({
      tabs: [
        httpTab("assert1", {
          assertions: [
            {
              id: "a1",
              source: "status",
              operator: "eq",
              expectedValue: "200",
              enabled: true,
            },
          ],
        }),
      ],
      activeTabId: "assert1",
    });
    const { result } = renderHook(() => useSendRequest("assert1"));
    await act(async () => {
      await result.current.send();
    });
    const assertionResults =
      useResponseStore.getState().assertionResults?.["assert1"];
    expect(assertionResults).toBeDefined();
    expect(assertionResults?.length).toBe(1);
  });
  describe("feedback counter", () => {
    const sent = () => readFeedbackState().counters.successfulRequests;

    beforeEach(() => safeStorage.remove(FEEDBACK_STATE_STORAGE_KEY));

    it("increments once for a successful HTTP send", async () => {
      useTabsStore.setState({ tabs: [httpTab("c1")], activeTabId: "c1" });
      const { result } = renderHook(() => useSendRequest("c1"));
      await act(async () => {
        await result.current.send();
      });
      expect(sent()).toBe(1);
    });

    it("increments once for a successful GraphQL send", async () => {
      useTabsStore.setState({ tabs: [gqlTab("c2")], activeTabId: "c2" });
      const { result } = renderHook(() => useSendRequest("c2"));
      await act(async () => {
        await result.current.send();
      });
      expect(sent()).toBe(1);
    });

    it("does not increment when the send throws", async () => {
      mocks.runRequest.mockRejectedValueOnce({
        type: "network",
        message: "offline",
      } satisfies RequestError);
      useTabsStore.setState({ tabs: [httpTab("c3")], activeTabId: "c3" });
      const { result } = renderHook(() => useSendRequest("c3"));
      await act(async () => {
        await result.current.send();
      });
      expect(sent()).toBe(0);
    });

    it("does not count an error status as a success", async () => {
      mocks.runRequest.mockResolvedValueOnce(sampleResponse({ status: 503 }));
      useTabsStore.setState({ tabs: [httpTab("c4")], activeTabId: "c4" });
      const { result } = renderHook(() => useSendRequest("c4"));
      await act(async () => {
        await result.current.send();
      });
      expect(sent()).toBe(0);
    });
  });
});
