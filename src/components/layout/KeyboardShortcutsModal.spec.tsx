/** @vitest-environment happy-dom */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHORTCUT_GROUPS } from "@/app/settings/constants";
import { isMac } from "@/lib/platform";
import { useUIStore } from "@/stores/useUIStore";
import enShortcuts from "../../../messages/en/shortcuts.json";
import { KeyboardShortcutsModal } from "./KeyboardShortcutsModal";

vi.mock("@/lib/platform", () => ({ isMac: vi.fn(() => false) }));

afterEach(() => {
  cleanup();
});

describe("KeyboardShortcutsModal", () => {
  // Literal expectations (not derived from SHORTCUT_GROUPS) so a dropped or
  // mislabelled binding fails here instead of passing tautologically.
  it("renders the chain group with every real binding, aliases included", () => {
    vi.mocked(isMac).mockReturnValue(false);
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);

    const groupCard = screen
      .getByText("Chain canvas")
      .closest("div.rounded-lg") as HTMLElement;
    const rows = Array.from(
      groupCard.querySelectorAll<HTMLElement>("div.divide-y > div"),
    ).map((row) => [
      within(row).getByText(/.+/, { selector: "span.text-sm" }).textContent,
      Array.from(row.querySelectorAll("kbd")).map((k) => k.textContent),
    ]);

    expect(rows).toEqual([
      ["Run chain", ["Ctrl", "Enter"]],
      ["Stop chain", ["Ctrl", "."]],
      ["Undo", ["Ctrl", "Z"]],
      ["Redo", ["Ctrl", "Shift", "Z"]],
      ["Delete selection", ["Delete", "Backspace"]],
      ["Duplicate selection", ["Ctrl", "D"]],
      ["Copy selection", ["Ctrl", "C"]],
      ["Paste", ["Ctrl", "V"]],
      ["Select all", ["Ctrl", "A"]],
      ["Open block menu", ["Ctrl", "Shift", "K", "/"]],
      ["Auto-layout", ["L"]],
      ["Fit view", ["F"]],
      ["Find node", ["Ctrl", "F"]],
      ["Keyboard shortcuts (canvas)", ["?"]],
    ]);
  });

  it("renders every registry group heading", () => {
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);

    for (const group of SHORTCUT_GROUPS) {
      expect(screen.getByText(enShortcuts[group.labelKey as keyof typeof enShortcuts])).toBeInTheDocument();
    }
  });

  it("explains Success/Fail handle semantics under the Chain canvas group", () => {
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);

    expect(
      screen.getByText(/Success handles connect to what runs next/i),
    ).toBeInTheDocument();
  });

  it("narrows the visible groups when searching", () => {
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText(/search/i), {
      target: { value: "run chain" },
    });

    expect(screen.getByText("Chain canvas")).toBeInTheDocument();
    expect(screen.queryByText("Tabs")).not.toBeInTheDocument();
  });

  it("shows a localized empty state when nothing matches", () => {
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText(/search/i), {
      target: { value: "zzz" },
    });

    expect(screen.getByText(/No shortcuts match/)).toBeInTheDocument();
  });

  it("closes on Escape", () => {
    const onOpenChange = vi.fn();
    render(<KeyboardShortcutsModal open onOpenChange={onOpenChange} />);

    fireEvent.keyDown(screen.getByRole("dialog"), {
      key: "Escape",
      code: "Escape",
    });

    expect(onOpenChange).toHaveBeenCalled();
  });

  it("offers Show tips only when tips are dismissed, and restores them", () => {
    useUIStore.setState({ hintsDismissed: false });
    const { rerender } = render(
      <KeyboardShortcutsModal open onOpenChange={vi.fn()} />,
    );
    expect(
      screen.queryByRole("button", { name: "Show tips" }),
    ).not.toBeInTheDocument();

    useUIStore.setState({ hintsDismissed: true });
    rerender(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Show tips" }));
    expect(useUIStore.getState().hintsDismissed).toBe(false);
  });

  it("lists the Relay shortcut for the platform", () => {
    vi.mocked(isMac).mockReturnValue(false);
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
    const row = screen.getByText("Toggle Relay").closest("div.flex");
    expect(
      Array.from(row?.querySelectorAll("kbd") ?? []).map((k) => k.textContent),
    ).toEqual(["Ctrl", "Shift", "L"]);

    cleanup();
    vi.mocked(isMac).mockReturnValue(true);
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
    const macRow = screen.getByText("Toggle Relay").closest("div.flex");
    expect(
      Array.from(macRow?.querySelectorAll("kbd") ?? []).map(
        (k) => k.textContent,
      ),
    ).toEqual(["⌘", "I"]);
  });

  it("lists New Relay chat with platform keycaps", () => {
    vi.mocked(isMac).mockReturnValue(false);
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
    const row = screen.getByText("New Relay chat").closest("div.flex");
    expect(
      Array.from(row?.querySelectorAll("kbd") ?? []).map((k) => k.textContent),
    ).toEqual(["Ctrl", "Shift", "O"]);
  });

  it("shows the Firefox caveat note under New Relay chat", () => {
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
    const notes = screen.getAllByTestId("shortcut-note");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toHaveTextContent(/firefox/i);
  });

  it("omits the Relay shortcut when the feature flag is off", () => {
    vi.stubEnv("NEXT_PUBLIC_RELAY_ENABLED", "false");
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Toggle Relay")).not.toBeInTheDocument();
    vi.unstubAllEnvs();
  });

  it("lists New Relay chat shortcut with the correct keycaps on Mac", () => {
    vi.mocked(isMac).mockReturnValue(true);
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
    const row = screen.getByText("New Relay chat").closest("div.flex");
    expect(row).toBeInTheDocument();
    const keycaps = Array.from(row?.querySelectorAll("kbd") ?? []).map(
      (k) => k.textContent,
    );
    // Mac keycap should be ⌘ Shift O
    expect(keycaps).toEqual(["⌘", "Shift", "O"]);
  });

  it("does not render Sparkles icon in the modal", () => {
    render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    // Ensure no lucide-sparkles icon exists
    const sparklesSvgs = dialog.querySelectorAll("svg.lucide-sparkles");
    expect(sparklesSvgs).toHaveLength(0);
  });

  describe("keyboard navigation", () => {
    const search = () => screen.getByRole("combobox");
    const activeLabel = () =>
      screen.getByRole("option", { selected: true }).textContent;

    it("pre-selects the first match and keeps focus in the input", () => {
      render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
      fireEvent.change(search(), { target: { value: "tab" } });

      const first = screen.getAllByRole("option")[0];
      expect(first).toHaveAttribute("aria-selected", "true");
      expect(search()).toHaveAttribute("aria-activedescendant", first.id);
      expect(search()).toHaveFocus();
    });

    it("moves with arrows, wraps, and jumps with Home/End", () => {
      render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
      const options = screen.getAllByRole("option");

      fireEvent.keyDown(search(), { key: "ArrowUp" });
      expect(screen.getAllByRole("option").at(-1)).toHaveAttribute(
        "aria-selected",
        "true",
      );
      fireEvent.keyDown(search(), { key: "ArrowDown" });
      expect(options[0]).toHaveAttribute("aria-selected", "true");
      fireEvent.keyDown(search(), { key: "End" });
      expect(options.at(-1)).toHaveAttribute("aria-selected", "true");
      fireEvent.keyDown(search(), { key: "Home" });
      expect(options[0]).toHaveAttribute("aria-selected", "true");
    });

    it("has no active row when nothing matches", () => {
      render(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
      fireEvent.change(search(), { target: { value: "zzz" } });

      expect(screen.queryByRole("option")).not.toBeInTheDocument();
      expect(search()).not.toHaveAttribute("aria-activedescendant");
    });

    it("closes then runs the highlighted global action on Enter", () => {
      const order: string[] = [];
      const onOpenChange = vi.fn(() => order.push("close"));
      const importAction = vi.fn(() => order.push("run"));
      render(
        <KeyboardShortcutsModal
          open
          onOpenChange={onOpenChange}
          actions={{ importCollection: importAction }}
        />,
      );
      fireEvent.change(search(), { target: { value: "import" } });
      expect(activeLabel()).toContain("Import");
      expect(screen.getByTestId("shortcut-run-hint")).toBeInTheDocument();

      fireEvent.keyDown(search(), { key: "Enter" });

      expect(order).toEqual(["close", "run"]);
    });

    it("closes then runs a global action when its row is clicked", () => {
      const order: string[] = [];
      const onOpenChange = vi.fn(() => order.push("close"));
      const importAction = vi.fn(() => order.push("run"));
      render(
        <KeyboardShortcutsModal
          open
          onOpenChange={onOpenChange}
          actions={{ importCollection: importAction }}
        />,
      );
      fireEvent.change(search(), { target: { value: "import" } });
      const hint = screen.getByTestId("shortcut-run-hint");
      expect(hint).toHaveTextContent("↵");
      expect(hint).toHaveTextContent("Run");
      expect(hint).not.toHaveTextContent("Enter");

      fireEvent.click(screen.getByRole("option", { name: /import/i }));

      expect(order).toEqual(["close", "run"]);
    });

    it("keeps context-bound rows inert on click", () => {
      const onOpenChange = vi.fn();
      render(
        <KeyboardShortcutsModal open onOpenChange={onOpenChange} actions={{}} />,
      );
      fireEvent.change(search(), { target: { value: "run chain" } });
      fireEvent.click(screen.getByRole("option"));
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it("shows no hint and does nothing on Enter for context-bound rows", () => {
      const onOpenChange = vi.fn();
      render(
        <KeyboardShortcutsModal open onOpenChange={onOpenChange} actions={{}} />,
      );
      fireEvent.change(search(), { target: { value: "run chain" } });

      expect(screen.queryByTestId("shortcut-run-hint")).not.toBeInTheDocument();
      fireEvent.keyDown(search(), { key: "Enter" });
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it("shows the Run legend only when a visible row can run", () => {
      const { rerender } = render(
        <KeyboardShortcutsModal open onOpenChange={vi.fn()} actions={{ importCollection: vi.fn() }} />,
      );
      const legendRun = () => screen.queryByText("Run", { selector: "span" });
      expect(legendRun()).toBeInTheDocument();

      fireEvent.change(search(), { target: { value: "zzz" } });
      expect(legendRun()).not.toBeInTheDocument();

      fireEvent.change(search(), { target: { value: "" } });
      rerender(<KeyboardShortcutsModal open onOpenChange={vi.fn()} />);
      expect(legendRun()).not.toBeInTheDocument();
    });
  });
});
