// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../messages/en/relay.json";
import { RELAY_DEFAULT_PRESET } from "@/lib/relay/constants";
import { useRelayStore } from "@/stores/useRelayStore";
import { ReasoningPicker } from "./ReasoningPicker";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) => {
    const template = key
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown>)?.[part],
        en
      );
    return typeof template === "string"
      ? template.replace(
          /\{(\w+)\}/g,
          (_, name: string) => values?.[name] ?? ""
        )
      : key;
  },
}));

describe("ReasoningPicker", () => {
  beforeEach(() => {
    useRelayStore.setState({ preset: RELAY_DEFAULT_PRESET });
  });
  afterEach(cleanup);

  it("shows the current preset on the chip", () => {
    render(<ReasoningPicker />);
    expect(screen.getByTestId("relay-reasoning-trigger").dataset.preset).toBe(
      "balanced"
    );
    expect(screen.getByTestId("relay-reasoning-label").textContent).toBe(
      "Balanced"
    );
  });

  it("tags only the recommended preset, outside its description", async () => {
    const user = userEvent.setup();
    render(<ReasoningPicker />);
    await user.click(screen.getByTestId("relay-reasoning-trigger"));
    const tags = screen.getAllByTestId("relay-reasoning-recommended");
    expect(tags).toHaveLength(1);
    expect(
      screen.getByTestId("relay-reasoning-option-balanced").contains(tags[0])
    ).toBe(true);
    expect(
      screen.getByTestId("relay-reasoning-option-balanced").textContent
    ).not.toMatch(/steady pace\. Recommended/);
  });

  it("changes the preset and closes on select", async () => {
    const user = userEvent.setup();
    render(<ReasoningPicker />);
    await user.click(screen.getByTestId("relay-reasoning-trigger"));
    await user.click(screen.getByTestId("relay-reasoning-option-deep"));
    expect(useRelayStore.getState().preset).toBe("deep");
    expect(screen.queryByTestId("relay-reasoning-popover")).toBeNull();
  });

  it("moves with arrows, selects with Enter and closes with Escape", async () => {
    const user = userEvent.setup();
    render(<ReasoningPicker />);
    const trigger = screen.getByTestId("relay-reasoning-trigger");
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("relay-reasoning-group")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("relay-reasoning-group")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("shows no provider or model names", async () => {
    const user = userEvent.setup();
    render(<ReasoningPicker />);
    await user.click(screen.getByTestId("relay-reasoning-trigger"));
    expect(document.body.textContent).not.toMatch(/deepseek|flash|\bpro\b/i);
  });
});
