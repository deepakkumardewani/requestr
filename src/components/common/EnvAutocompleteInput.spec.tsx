/** @vitest-environment happy-dom */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnvAutocompleteInput } from "./EnvAutocompleteInput";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: { name?: string }) =>
    `${key}:${values?.name ?? ""}`,
}));

vi.mock("@/stores/useEnvironmentsStore", () => {
  const state = {
    activeEnvId: "e1",
    environments: [
      {
        id: "e1",
        variables: [
          { key: "FILLED", initialValue: "x", currentValue: "" },
          { key: "BLANK", initialValue: "", currentValue: "" },
        ],
      },
    ],
  };
  return {
    useEnvironmentsStore: (select: (s: typeof state) => unknown) =>
      select(state),
  };
});

vi.mock("@/hooks/useEnvVariableOptions", () => ({
  useEnvVariableOptions: () => [
    { key: "API_KEY", preview: "••••••••", isSecret: true },
    { key: "API_URL", preview: "https://api.test", isSecret: false },
    { key: "OTHER", preview: "", isSecret: false },
  ],
}));

function ControlledEnvInput({
  initial = "",
  onOuterKeyDown,
}: {
  initial?: string;
  onOuterKeyDown?: (key: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: test harness observing key bubbling
    <div onKeyDown={(e) => onOuterKeyDown?.(e.key)}>
      <EnvAutocompleteInput
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label="env"
      />
    </div>
  );
}

function input(): HTMLInputElement {
  return screen.getByLabelText("env") as HTMLInputElement;
}

afterEach(() => {
  cleanup();
});

describe("EnvAutocompleteInput", () => {
  it("shows suggestions with value previews when typing after {{", () => {
    render(
      <EnvAutocompleteInput value="" onChange={vi.fn()} aria-label="env" />,
    );
    fireEvent.change(input(), { target: { value: "prefix {{API" } });

    expect(screen.getByText("API_KEY")).toBeInTheDocument();
    expect(screen.getByText("https://api.test")).toBeInTheDocument();
    expect(screen.getByText("••••••••")).toBeInTheDocument();
    expect(screen.queryByText("OTHER")).not.toBeInTheDocument();
    expect(input()).toHaveAttribute("aria-expanded", "true");
  });

  it("completes the first match on Enter", async () => {
    const user = userEvent.setup();
    render(<ControlledEnvInput />);
    await user.type(input(), "x {{{{API");
    expect(await screen.findByText("API_KEY")).toBeInTheDocument();

    await user.keyboard("{Enter}");

    expect(input()).toHaveValue("x {{API_KEY}}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("moves with ArrowDown and accepts with Tab", async () => {
    const user = userEvent.setup();
    render(<ControlledEnvInput />);
    await user.type(input(), "{{{{API");
    await user.keyboard("{ArrowDown}");

    expect(screen.getByRole("option", { name: /API_URL/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.keyboard("{Tab}");

    expect(input()).toHaveValue("{{API_URL}}");
  });

  it("wraps around with ArrowUp", async () => {
    const user = userEvent.setup();
    render(<ControlledEnvInput />);
    await user.type(input(), "{{{{");
    await user.keyboard("{ArrowUp}");

    expect(screen.getByRole("option", { name: /OTHER/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("closes on Escape without letting it reach the host panel", async () => {
    const user = userEvent.setup();
    const outer = vi.fn();
    render(<ControlledEnvInput onOuterKeyDown={outer} />);
    await user.type(input(), "{{{{API");
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(outer).not.toHaveBeenCalledWith("Escape");
  });

  it("completes at a mid-string caret and keeps the text after it", async () => {
    const user = userEvent.setup();
    render(<ControlledEnvInput initial="/users" />);
    const el = input();
    el.focus();
    el.setSelectionRange(0, 0);
    await user.keyboard("{{{{API_U");
    expect(screen.getByText("API_URL")).toBeInTheDocument();

    await user.keyboard("{Enter}");

    expect(el).toHaveValue("{{API_URL}}/users");
  });

  it("picks an option with the mouse", async () => {
    const user = userEvent.setup();
    render(<ControlledEnvInput />);
    await user.type(input(), "{{{{OT");
    fireEvent.mouseDown(screen.getByRole("option", { name: /OTHER/ }));

    expect(input()).toHaveValue("{{OTHER}}");
  });

  it("forwards keys to the caller when the list is closed", () => {
    const onKeyDown = vi.fn();
    render(
      <EnvAutocompleteInput
        value="plain"
        onChange={vi.fn()}
        onKeyDown={onKeyDown}
        aria-label="env"
      />,
    );
    fireEvent.keyDown(input(), { key: "Enter" });

    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("colours closed references by resolution state and leaves other text alone", () => {
    render(
      <EnvAutocompleteInput
        value="a {{FILLED}} b {{BLANK}} c {{nope}} {{open"
        onChange={vi.fn()}
        aria-label="env"
      />,
    );
    const overlay = screen.getByTestId("env-highlight-overlay");
    const kinds = Array.from(overlay.querySelectorAll("[data-kind]")).map(
      (el) => [el.textContent, el.getAttribute("data-kind")],
    );
    expect(kinds).toEqual([
      ["{{FILLED}}", "valid"],
      ["{{BLANK}}", "empty"],
      ["{{nope}}", "missing"],
    ]);
    expect(overlay.getAttribute("aria-hidden")).toBe("true");
  });

  it("renders no overlay without a closed reference", () => {
    render(
      <EnvAutocompleteInput value="plain {{open" onChange={vi.fn()} aria-label="env" />,
    );
    expect(screen.queryByTestId("env-highlight-overlay")).toBeNull();
  });

  describe("status tooltip", () => {
    const TIP = "missing:nope";

    function hoverMissingToken() {
      render(<ControlledEnvInput initial="{{nope}} tail" />);
      fireEvent.mouseMove(input(), { clientX: 0, clientY: 0 });
      expect(screen.queryByText(TIP)).not.toBeNull();
    }

    it("opens on hover over an unresolved token", () => {
      hoverMissingToken();
    });

    it("closes when the field scrolls", () => {
      hoverMissingToken();
      fireEvent.scroll(input());
      expect(screen.queryByText(TIP)).toBeNull();
    });

    it("closes on input", () => {
      hoverMissingToken();
      fireEvent.change(input(), { target: { value: "{{nope}} tail!" } });
      expect(screen.queryByText(TIP)).toBeNull();
    });

    it("closes on keydown", () => {
      hoverMissingToken();
      fireEvent.keyDown(input(), { key: "a" });
      expect(screen.queryByText(TIP)).toBeNull();
    });

    it("stays closed while the suggestion popup is open", () => {
      render(<ControlledEnvInput initial="{{nope}} " />);
      const field = input();
      fireEvent.change(field, { target: { value: "{{nope}} {{API" } });
      expect(field).toHaveAttribute("aria-expanded", "true");
      fireEvent.mouseMove(field, { clientX: 0, clientY: 0 });
      expect(screen.queryByText(TIP)).toBeNull();
    });
  });
});
