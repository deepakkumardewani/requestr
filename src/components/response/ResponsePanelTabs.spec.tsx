/** @vitest-environment happy-dom */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useResponseStore } from "@/stores/useResponseStore";
import { useTabsStore } from "@/stores/useTabsStore";
import type { HttpTab } from "@/types";

vi.mock("@/lib/idb", () => ({ getDB: vi.fn(() => null) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({
  default: (_fn: unknown) => () => null,
}));
vi.mock("@/hooks/useAI", () => ({
  useAI: vi.fn(() => ({ run: vi.fn(), loading: false, error: null, reset: vi.fn() })),
}));

import React from "react";
import { ResponsePanel } from "./ResponsePanel";

function resetStores() {
  useTabsStore.setState({ tabs: [], activeTabId: null });
  useResponseStore.setState({
    responses: {},
    loading: {},
    errors: {},
    scriptLogs: {},
    assertionResults: {},
    unresolvedVars: {},
  });
}

function seedTab(): string {
  useTabsStore.getState().openTab({ type: "http" } as Partial<HttpTab>);
  return (useTabsStore.getState().tabs[0] as HttpTab).tabId;
}

function seedResponse(tabId: string, overrides: Record<string, unknown> = {}) {
  useResponseStore.setState({
    responses: {
      [tabId]: {
        status: 200,
        statusText: "OK",
        headers: { "content-type": "application/json" },
        body: '{"ok":true}',
        duration: 100,
        size: 20,
        url: "https://example.com",
        method: "GET",
        timestamp: Date.now(),
        timing: undefined,
        ...overrides,
      },
    },
  });
}

afterEach(() => {
  cleanup();
  resetStores();
  vi.clearAllMocks();
});

// ── 3.1 Restructured tabs ────────────────────────────────────────────────────

describe("ResponsePanel — tab restructure (Epic 3.1)", () => {
  it("shows Response, Headers, Timing as primary tabs", () => {
    const tabId = seedTab();
    seedResponse(tabId);

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(screen.getByTestId("response-tab-response")).toBeInTheDocument();
    expect(screen.getByTestId("response-tab-headers")).toBeInTheDocument();
    expect(screen.getByTestId("response-tab-timing")).toBeInTheDocument();
  });

  it("renders Console, Transform and Code as direct tabs with no More menu", () => {
    const tabId = seedTab();
    seedResponse(tabId);

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(screen.queryByTestId("response-tab-more")).not.toBeInTheDocument();
    expect(screen.getByTestId("response-tab-console")).toBeInTheDocument();
    expect(screen.getByTestId("response-tab-tests")).toBeInTheDocument();
    expect(screen.getByTestId("response-tab-transform")).toBeInTheDocument();
    expect(screen.getByTestId("response-tab-code")).toBeInTheDocument();
    expect(screen.getByTestId("response-tab-separator")).toBeInTheDocument();
  });

  it("does NOT show separate pretty/raw/preview tabs in the bar", () => {
    const tabId = seedTab();
    seedResponse(tabId);

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(screen.queryByTestId("response-tab-pretty")).not.toBeInTheDocument();
    expect(screen.queryByTestId("response-tab-raw")).not.toBeInTheDocument();
  });

  it("shows a red dot on Console when a log line is an error", () => {
    const tabId = seedTab();
    seedResponse(tabId);
    useResponseStore.setState(() => ({
      scriptLogs: { [tabId]: ["[error] boom"] },
    }));

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(
      screen.getByTestId("response-tab-console-indicator"),
    ).toHaveAttribute("data-indicator", "fail");
  });

  it("gives the active tab the accent underline and no shadow", async () => {
    const user = userEvent.setup();
    const tabId = seedTab();
    seedResponse(tabId);

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);
    await user.click(screen.getByTestId("response-tab-console"));

    const tab = screen.getByTestId("response-tab-console");
    expect(tab).toHaveClass(
      "data-active:border-b-theme-accent",
      "data-active:hover:text-theme-accent-text",
      "group-data-[variant=default]/tabs-list:data-active:shadow-none",
    );
  });

  it("shows a neutral dot on Console when it has logs", () => {
    const tabId = seedTab();
    seedResponse(tabId);
    useResponseStore.setState(() => ({
      scriptLogs: { [tabId]: ["hello"] },
    }));

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(
      screen.getByTestId("response-tab-console-indicator"),
    ).toHaveAttribute("data-indicator", "neutral");
  });

  it("shows a red dot on Tests when assertions have failures", () => {
    const tabId = seedTab();
    seedResponse(tabId);
    useResponseStore.setState(() => ({
      assertionResults: { [tabId]: [{ passed: false, name: "status is 200", actual: "500", assertionId: "test1" }] },
    }));

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(
      screen.getByTestId("response-tab-tests-indicator"),
    ).toHaveAttribute("data-indicator", "fail");
  });

  it("shows a green dot on Tests when all assertions pass", () => {
    const tabId = seedTab();
    seedResponse(tabId);
    useResponseStore.setState(() => ({
      assertionResults: { [tabId]: [{ passed: true, name: "status is 200", actual: "200", assertionId: "test1" }] },
    }));

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(
      screen.getByTestId("response-tab-tests-indicator"),
    ).toHaveAttribute("data-indicator", "pass");
  });

  it("activates the Console tab when clicked", async () => {
    const user = userEvent.setup();
    const tabId = seedTab();
    seedResponse(tabId);

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    await user.click(screen.getByTestId("response-tab-console"));

    await waitFor(() => {
      expect(screen.getByTestId("response-tab-console")).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  });
});

// ── 3.2 View mode toggle ─────────────────────────────────────────────────────

describe("ResponsePanel — view mode toggle (Epic 3.2)", () => {
  it("renders pretty/raw/preview toggle buttons in the Response tab", () => {
    const tabId = seedTab();
    seedResponse(tabId);

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(screen.getByTestId("view-mode-pretty")).toBeInTheDocument();
    expect(screen.getByTestId("view-mode-raw")).toBeInTheDocument();
    expect(screen.getByTestId("view-mode-preview")).toBeInTheDocument();
  });

  it("defaults to pretty mode for JSON content-type", () => {
    const tabId = seedTab();
    seedResponse(tabId, { headers: { "content-type": "application/json" } });

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(screen.getByTestId("view-mode-pretty")).toHaveClass("bg-accent");
  });

  it("auto-detects preview mode for text/html content-type", async () => {
    const tabId = seedTab();
    seedResponse(tabId, { headers: { "content-type": "text/html" } });

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId("view-mode-preview")).toHaveClass("bg-accent");
    });
  });

  it("auto-detects raw mode for text/plain content-type", async () => {
    const tabId = seedTab();
    seedResponse(tabId, { headers: { "content-type": "text/plain" } });

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId("view-mode-raw")).toHaveClass("bg-accent");
    });
  });

  it("switches view mode when toggle button is clicked", async () => {
    const user = userEvent.setup();
    const tabId = seedTab();
    seedResponse(tabId);

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    await user.click(screen.getByTestId("view-mode-raw"));

    expect(screen.getByTestId("view-mode-raw")).toHaveClass("bg-accent");
    expect(screen.getByTestId("view-mode-pretty")).not.toHaveClass("bg-accent");
  });
});

// ── header count in tab label ────────────────────────────────────────────────

describe("ResponsePanel — Headers tab label", () => {
  it("shows header count in the Headers tab label", () => {
    const tabId = seedTab();
    seedResponse(tabId, {
      headers: {
        "content-type": "application/json",
        "x-request-id": "abc",
        "cache-control": "no-cache",
      },
    });

    render(<ResponsePanel tabId={tabId} onSendForce={vi.fn()} />);

    expect(screen.getByTestId("response-tab-headers")).toHaveTextContent("(3)");
  });
});
