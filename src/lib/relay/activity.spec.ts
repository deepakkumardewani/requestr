import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import type { RelayChatStatus } from "@/hooks/useRelayChat";
import { containsRawId, deriveActivity, failedTarget } from "./activity";

const user: UIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "hi" }],
};

const assistant = (parts: unknown[]): UIMessage =>
  ({ id: "a1", role: "assistant", parts }) as UIMessage;

const toolPart = (type: string, state: string, input?: unknown) => ({
  type,
  toolCallId: "c1",
  state,
  input,
});

const THINKING = { kind: "thinking" };

describe("deriveActivity", () => {
  it.each<RelayChatStatus>(["ready", "error"])("is null when the turn is %s", (status) => {
    expect(deriveActivity([user], status)).toBeNull();
  });

  it.each<RelayChatStatus>(["submitted", "streaming"])(
    "is thinking while %s and the last message is the user's",
    (status) => {
      expect(deriveActivity([user], status)).toEqual(THINKING);
    },
  );

  it("is thinking with no messages at all while submitted", () => {
    expect(deriveActivity([], "submitted")).toEqual(THINKING);
  });

  it("is thinking when the assistant message has no parts", () => {
    expect(deriveActivity([user, assistant([])], "streaming")).toEqual(THINKING);
  });

  it("ignores step-start and reasoning parts", () => {
    const parts = [{ type: "step-start" }, { type: "reasoning", text: "hmm" }];
    expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual(THINKING);
  });

  it("is null once assistant text has started", () => {
    const parts = [{ type: "text", text: "Here" }];
    expect(deriveActivity([user, assistant(parts)], "streaming")).toBeNull();
  });

  it("is thinking while the assistant text part is still empty", () => {
    const parts = [{ type: "text", text: "" }];
    expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual(THINKING);
  });

  it("is thinking after a non-tool, non-text part such as a source", () => {
    const parts = [{ type: "source-url", sourceId: "s", url: "https://x.test" }];
    expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual(THINKING);
  });

  it.each(["input-streaming", "input-available"])(
    "returns the tool step for a call in state %s",
    (state) => {
      const input = { name: "Orders", parentId: null };
      const parts = [toolPart("tool-create_collection", state, input)];
      expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual({
        kind: "tool",
        toolName: "create_collection",
        input,
      });
    },
  );

  it("shows only the last tool when earlier ones have finished", () => {
    const parts = [
      toolPart("tool-get_request", "output-available", { id: "r1" }),
      toolPart("tool-search_workspace", "input-available", { query: "a" }),
    ];
    expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual({
      kind: "tool",
      toolName: "search_workspace",
      input: { query: "a" },
    });
  });

  it.each(["output-available", "output-error"])(
    "is thinking once the last tool call is %s",
    (state) => {
      const parts = [toolPart("tool-get_request", state, { id: "r1" })];
      expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual(THINKING);
    },
  );

  it("is null when the in-flight call waits for the user (confirm tool)", () => {
    const parts = [toolPart("tool-delete_requests", "input-available", { ids: ["r1"] })];
    expect(deriveActivity([user, assistant(parts)], "streaming")).toBeNull();
  });

  it("is null when the in-flight call is a question", () => {
    const parts = [
      toolPart("tool-ask_user", "input-available", {
        question: "Which one?",
        options: ["A", "B"],
      }),
    ];
    expect(deriveActivity([user, assistant(parts)], "streaming")).toBeNull();
  });

  it("still shows the step when a confirm tool's input is malformed", () => {
    const parts = [toolPart("tool-delete_requests", "input-available", { ids: [] })];
    expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual({
      kind: "tool",
      toolName: "delete_requests",
      input: { ids: [] },
    });
  });

  it("returns an unregistered tool as a tool step so the label can go generic", () => {
    const parts = [toolPart("tool-mystery", "input-streaming")];
    expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual({
      kind: "tool",
      toolName: "mystery",
      input: undefined,
    });
  });

  describe("reasoning tail", () => {
    const reasoning = (state: string, text: string) => ({
      type: "reasoning",
      state,
      text,
    });

    it("yields to live reasoning text instead of a bare Thinking label", () => {
      const parts = [reasoning("streaming", "weighing the options")];
      expect(deriveActivity([user, assistant(parts)], "streaming")).toBeNull();
    });

    it("still shows Thinking while the streaming reasoning is empty", () => {
      const parts = [reasoning("streaming", "  ")];
      expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual(
        THINKING,
      );
    });

    it("shows Thinking once the reasoning is done and nothing else follows", () => {
      const parts = [reasoning("done", "finished thought")];
      expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual(
        THINKING,
      );
    });

    it("shows the tool step when a tool call follows the reasoning", () => {
      const parts = [
        reasoning("streaming", "plan"),
        toolPart("tool-list_collections", "input-streaming"),
      ];
      expect(deriveActivity([user, assistant(parts)], "streaming")).toEqual({
        kind: "tool",
        toolName: "list_collections",
        input: undefined,
      });
    });

    it("is null when not generating, even with streaming reasoning", () => {
      const parts = [reasoning("streaming", "plan")];
      expect(deriveActivity([user, assistant(parts)], "ready")).toBeNull();
    });
  });
});

describe("failedTarget", () => {
  const lookup = {
    requestName: (id: string) => (id === "r1" ? "Login" : undefined),
    chainName: (id: string) => (id === "c1" ? "Checkout" : undefined),
  };

  it("names a request by id", () => {
    expect(failedTarget({ requestId: "r1" }, lookup)).toEqual({
      kind: "request",
      name: "Login",
    });
  });

  it("names a chain by id", () => {
    expect(failedTarget({ chainId: "c1" }, lookup)).toEqual({
      kind: "chain",
      name: "Checkout",
    });
  });

  it("gives a null name for an id that matches nothing", () => {
    expect(failedTarget({ requestId: "nope" }, lookup)).toEqual({
      kind: "request",
      name: null,
    });
  });

  it("returns null for non-object or id-less input", () => {
    expect(failedTarget(null, lookup)).toBeNull();
    expect(failedTarget("x", lookup)).toBeNull();
    expect(failedTarget({ other: 1 }, lookup)).toBeNull();
  });
});

describe("containsRawId", () => {
  it("detects a uuid and ignores plain names", () => {
    expect(
      containsRawId("see 123e4567-e89b-12d3-a456-426614174000 here"),
    ).toBe(true);
    expect(containsRawId("Login request")).toBe(false);
  });
});
