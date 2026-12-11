/** @vitest-environment happy-dom */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useStickToBottomContext } from "use-stick-to-bottom";
import { DisclosureToggle } from "./DisclosureToggle";
import { ThreadScrollPin } from "./ThreadScrollPin";

vi.mock("use-stick-to-bottom", () => ({ useStickToBottomContext: vi.fn() }));

afterEach(cleanup);

describe("DisclosureToggle", () => {
  it("wires aria-expanded and aria-controls and renders the label", () => {
    render(
      <DisclosureToggle open={false} controls="body-1" onToggle={() => {}}>
        <span>Worked for 3s</span>
      </DisclosureToggle>,
    );
    const button = screen.getByRole("button", { name: "Worked for 3s" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAttribute("aria-controls", "body-1");
  });

  it("calls onToggle on click and rotates the chevron when open", () => {
    const onToggle = vi.fn();
    const { container, rerender } = render(
      <DisclosureToggle open={false} controls="b" onToggle={onToggle}>
        x
      </DisclosureToggle>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(container.querySelector("svg")?.getAttribute("class")).not.toContain(
      "rotate-90",
    );
    rerender(
      <DisclosureToggle open controls="b" onToggle={onToggle}>
        x
      </DisclosureToggle>,
    );
    expect(container.querySelector("svg")?.getAttribute("class")).toContain(
      "rotate-90",
    );
  });

  it("uses an inset, keyboard-only focus ring with no horizontal bleed", () => {
    render(
      <DisclosureToggle open={false} controls="b" onToggle={() => {}}>
        x
      </DisclosureToggle>,
    );
    const cls = screen.getByRole("button").className;
    expect(cls).toContain("focus-visible:ring-inset");
    expect(cls).not.toContain("focus-visible:ring-2");
    expect(cls).not.toMatch(/-mx-/);
  });
});

describe("DisclosureToggle inside a thread", () => {
  function renderInThread(open: boolean) {
    const stopScroll = vi.fn();
    const scrollToBottom = vi.fn();
    vi.mocked(useStickToBottomContext).mockReturnValue({
      stopScroll,
      scrollToBottom,
    } as never);
    render(
      <ThreadScrollPin lastUserId="u1">
        <DisclosureToggle open={open} controls="b" onToggle={() => {}}>
          x
        </DisclosureToggle>
      </ThreadScrollPin>,
    );
    return { stopScroll, scrollToBottom };
  }

  it("releases the bottom pin when opening", () => {
    const { stopScroll } = renderInThread(false);
    fireEvent.click(screen.getByRole("button"));
    expect(stopScroll).toHaveBeenCalledTimes(1);
  });

  it("keeps the pin when closing", () => {
    const { stopScroll } = renderInThread(true);
    fireEvent.click(screen.getByRole("button"));
    expect(stopScroll).not.toHaveBeenCalled();
  });

  it("re-pins to the bottom when a new user message arrives", () => {
    const stopScroll = vi.fn();
    const scrollToBottom = vi.fn();
    vi.mocked(useStickToBottomContext).mockReturnValue({
      stopScroll,
      scrollToBottom,
    } as never);
    const { rerender } = render(
      <ThreadScrollPin lastUserId="u1">x</ThreadScrollPin>,
    );
    scrollToBottom.mockClear();
    rerender(<ThreadScrollPin lastUserId="u2">x</ThreadScrollPin>);
    expect(scrollToBottom).toHaveBeenCalledTimes(1);
    rerender(<ThreadScrollPin lastUserId="u2">y</ThreadScrollPin>);
    expect(scrollToBottom).toHaveBeenCalledTimes(1);
  });
});
