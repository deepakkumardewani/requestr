/** @vitest-environment happy-dom */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { ReasoningBlock } from "./ReasoningBlock";

vi.mock("next-intl", async () => {
  const { relayIntlMock } = await import("./relayIntlMock");
  return relayIntlMock();
});

vi.mock("./RelayMarkdown", () => ({
  RelayMarkdown: ({ text }: { text: string }) => (
    <div data-testid="relay-markdown">{text}</div>
  ),
}));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const toggle = () => screen.getByRole("button");

describe("ReasoningBlock", () => {
  it("streams collapsed: shimmering label, no body, no pulse dot", () => {
    render(<ReasoningBlock text="weighing options" streaming />);
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(toggle()).toHaveTextContent("Thinking");
    expect(screen.queryByTestId("relay-markdown")).toBeNull();
    expect(screen.queryByTestId("relay-reasoning-live")).toBeNull();
    expect(screen.getByTestId("relay-reasoning-label").className).toContain(
      "relay-thinking-shimmer",
    );
  });

  it("shows the live text only once the user opens it while streaming", () => {
    render(<ReasoningBlock text="weighing options" streaming />);
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("relay-markdown")).toHaveTextContent(
      "weighing options",
    );
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("drops the shimmer under reduced motion and when not streaming", () => {
    useSettingsStore.setState({ reducedMotion: "on" });
    const { unmount } = render(<ReasoningBlock text="x" streaming />);
    expect(
      screen.getByTestId("relay-reasoning-label").className,
    ).not.toContain("relay-thinking-shimmer");
    unmount();
    useSettingsStore.setState({ reducedMotion: "system" });
    render(<ReasoningBlock text="x" streaming={false} seconds={2} />);
    expect(
      screen.getByTestId("relay-reasoning-label").className,
    ).not.toContain("relay-thinking-shimmer");
  });

  it("is collapsed with 'Thought for Ns' once done", () => {
    render(<ReasoningBlock text="done thinking" streaming={false} seconds={7} />);
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(toggle()).toHaveTextContent("Thought for 7s");
    expect(screen.getByTestId("relay-reasoning-body")).not.toBeVisible();
    expect(toggle().getAttribute("aria-controls")).toBe(
      screen.getByTestId("relay-reasoning-body").id,
    );
    expect(screen.queryByTestId("relay-reasoning-live")).toBeNull();
  });

  it("falls back to a bare 'Thought' when untimed", () => {
    render(<ReasoningBlock text="x" streaming={false} />);
    expect(screen.getByTestId("relay-reasoning-label").textContent).toBe(
      "Thought",
    );
  });

  it("collapses when streaming ends", () => {
    const { rerender } = render(<ReasoningBlock text="abc" streaming />);
    rerender(<ReasoningBlock text="abc" streaming={false} seconds={2} />);
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("relay-reasoning-body")).toHaveAttribute(
      "data-state",
      "closed",
    );
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByTestId("relay-markdown")).toBeNull();
  });

  it("times the thought on the client when no step timing exists", () => {
    const { rerender } = render(<ReasoningBlock text="abc" streaming />);
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    rerender(<ReasoningBlock text="abc" streaming={false} />);
    expect(toggle()).toHaveTextContent("Thought for 4s");
  });

  it("shows <1s for a thought measured under half a second", () => {
    const { rerender } = render(<ReasoningBlock text="abc" streaming />);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    rerender(<ReasoningBlock text="abc" streaming={false} />);
    expect(toggle()).toHaveTextContent("Thought for <1s");
  });

  it("runs the body fade normally and drops it under reduced motion", () => {
    const { unmount } = render(<ReasoningBlock text="x" streaming />);
    expect(screen.getByTestId("relay-reasoning-body").className).toContain(
      "data-[state=open]:animate-in",
    );
    unmount();
    useSettingsStore.setState({ reducedMotion: "on" });
    render(<ReasoningBlock text="x" streaming />);
    expect(
      screen.getByTestId("relay-reasoning-body").className,
    ).not.toContain("animate-in");
    useSettingsStore.setState({ reducedMotion: "system" });
  });

  it("never shows 0s for a sub-second thought", () => {
    render(<ReasoningBlock text="x" streaming={false} seconds={0} />);
    expect(toggle()).toHaveTextContent("Thought for <1s");
  });

  it("expands and collapses on click, wiring aria-controls to the body", () => {
    render(<ReasoningBlock text="secret thoughts" streaming={false} seconds={3} />);
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    const body = screen.getByTestId("relay-reasoning-body");
    expect(toggle().getAttribute("aria-controls")).toBe(body.id);
    expect(body).toHaveTextContent("secret thoughts");
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("toggles from the keyboard with Enter", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(<ReasoningBlock text="kbd" streaming={false} seconds={1} />);
    await user.tab();
    expect(toggle()).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Enter}");
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps a manual open when streaming continues", () => {
    const { rerender } = render(<ReasoningBlock text="a" streaming />);
    fireEvent.click(toggle());
    rerender(<ReasoningBlock text="a more" streaming />);
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
  });
});
