/** @vitest-environment happy-dom */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangesSummary as Model, SummaryRow } from "@/lib/relay/changesSummary";
import { createTranslator } from "use-intl";
import { ChangesSummary } from "./ChangesSummary";
import { relayMessages } from "./relayIntlMock";

const en = relayMessages("en");

vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) =>
    createTranslator({
      locale: "en",
      messages: { relay: en } as never,
      namespace: namespace as never,
    }),
}));

afterEach(cleanup);

const row = (overrides: Partial<SummaryRow> = {}): SummaryRow => ({
  changeId: "c1",
  op: "created",
  kind: "request",
  label: "List users",
  undone: false,
  open: { target: { kind: "request", id: "r1" } },
  ...overrides,
});

const model = (rows: SummaryRow[], groups: Model["groups"] = []): Model => ({
  rows,
  groups,
});

describe("ChangesSummary", () => {
  it("renders nothing without rows", () => {
    const { container } = render(<ChangesSummary summary={model([])} onOpen={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the headline, rows and the turn action", () => {
    render(
      <ChangesSummary
        summary={model(
          [row(), row({ changeId: "c2", op: "updated", kind: "chain", label: "Flow" })],
          [
            { op: "created", kind: "request", count: 1 },
            { op: "updated", kind: "chain", count: 1 },
          ],
        )}
        onOpen={vi.fn()}
        action={<button type="button">Undo all</button>}
      />,
    );
    expect(screen.getByTestId("relay-changes-headline")).toHaveTextContent(
      "Created 1 request, updated 1 chain",
    );
    expect(screen.getByRole("region", { name: "Changes in this reply" })).toBeInTheDocument();
    const rows = screen.getAllByTestId("relay-changes-row");
    expect(rows.map((item) => item.getAttribute("data-op"))).toEqual(["created", "updated"]);
    expect(screen.getByRole("button", { name: "Undo all" })).toBeInTheDocument();
  });

  it("opens the row's target when Open is clicked", () => {
    const onOpen = vi.fn();
    render(<ChangesSummary summary={model([row()])} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith({ kind: "request", id: "r1" });
  });

  it("labels a settings row Open Settings and opens its section", () => {
    const onOpen = vi.fn();
    const target = { kind: "settings", id: "global" } as const;
    render(
      <ChangesSummary
        summary={model([row({ kind: "item", open: { target } })])}
        onOpen={onOpen}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(target);
  });

  it("strikes through the label of an undone row only", () => {
    render(
      <ChangesSummary
        summary={model([
          row({ label: "Gone", undone: true, open: null }),
          row({ changeId: "c2", label: "Kept" }),
        ])}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText("Gone")).toHaveClass("line-through");
    expect(screen.getByText("Kept")).not.toHaveClass("line-through");
  });

  it("renders no Open control (not even disabled) when a row cannot open", () => {
    render(<ChangesSummary summary={model([row({ open: null })])} onOpen={vi.fn()} />);
    const item = screen.getByTestId("relay-changes-row");
    expect(within(item).queryByRole("button")).toBeNull();
  });

  it("renders without a Show details control", () => {
    render(<ChangesSummary summary={model([row()])} onOpen={vi.fn()} />);
    expect(screen.queryByText(/show details/i)).toBeNull();
  });

  describe("row cap and disclosure", () => {
    const rowsOf = (count: number, overrides: Partial<SummaryRow> = {}) =>
      Array.from({ length: count }, (_, index) =>
        row({ changeId: `c${index}`, label: `Item ${index}`, ...overrides }),
      );

    it.each([1, 5])("shows no toggle for %i rows", (count) => {
      render(<ChangesSummary summary={model(rowsOf(count))} onOpen={vi.fn()} />);
      expect(screen.getAllByTestId("relay-changes-row")).toHaveLength(count);
      expect(screen.queryByTestId("relay-changes-toggle")).toBeNull();
    });

    it("caps at 5 rows and offers Show N more with the hidden count", () => {
      render(<ChangesSummary summary={model(rowsOf(8))} onOpen={vi.fn()} />);
      expect(screen.getAllByTestId("relay-changes-row")).toHaveLength(5);
      const toggle = screen.getByTestId("relay-changes-toggle");
      expect(toggle).toHaveTextContent("Show 3 more");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
    });

    it("shows a count of 1 for exactly six rows", () => {
      render(<ChangesSummary summary={model(rowsOf(6))} onOpen={vi.fn()} />);
      expect(screen.getByTestId("relay-changes-toggle")).toHaveTextContent("Show 1 more");
    });

    it("expands to every row and collapses back", () => {
      render(<ChangesSummary summary={model(rowsOf(7))} onOpen={vi.fn()} />);
      const toggle = screen.getByTestId("relay-changes-toggle");

      fireEvent.click(toggle);
      expect(screen.getAllByTestId("relay-changes-row")).toHaveLength(7);
      expect(toggle).toHaveTextContent("Show less");
      expect(toggle).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(toggle);
      expect(screen.getAllByTestId("relay-changes-row")).toHaveLength(5);
      expect(toggle).toHaveTextContent("Show 2 more");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
    });

    it("keeps the toggle controlling the list it expands", () => {
      render(<ChangesSummary summary={model(rowsOf(6))} onOpen={vi.fn()} />);
      const listId = screen.getByTestId("relay-changes-toggle").getAttribute("aria-controls");
      expect(listId).toBeTruthy();
      expect(screen.getByRole("list")).toHaveAttribute("id", listId as string);
    });
  });

  describe("verb prefix", () => {
    const named = (changeId: string, op: SummaryRow["op"]) =>
      row({ changeId, op, name: `Name ${changeId}`, label: `Label ${changeId}` });

    it("omits the verb when every row shares the op", () => {
      render(
        <ChangesSummary
          summary={model([named("a", "created"), named("b", "created")])}
          onOpen={vi.fn()}
        />,
      );
      expect(screen.queryByText("Created")).toBeNull();
      expect(screen.getByText("Name a")).toBeInTheDocument();
    });

    it("prefixes each named row with its own verb when ops are mixed", () => {
      render(
        <ChangesSummary
          summary={model([named("a", "created"), named("b", "deleted")])}
          onOpen={vi.fn()}
        />,
      );
      const [first, second] = screen.getAllByTestId("relay-changes-row");
      expect(within(first as HTMLElement).getByText("Created")).toBeInTheDocument();
      expect(within(second as HTMLElement).getByText("Deleted")).toBeInTheDocument();
    });

    it("shows no verb on a mixed-op row that has no name", () => {
      render(
        <ChangesSummary
          summary={model([
            row({ changeId: "a", op: "created", label: "Plain" }),
            named("b", "updated"),
          ])}
          onOpen={vi.fn()}
        />,
      );
      const [first] = screen.getAllByTestId("relay-changes-row");
      expect(within(first as HTMLElement).queryByText("Created")).toBeNull();
    });
  });

  describe("icon-only controls", () => {
    it("names the Undo and Open buttons for assistive tech", () => {
      render(
        <ChangesSummary summary={model([row()])} onOpen={vi.fn()} onUndoRow={vi.fn()} />,
      );
      const item = screen.getByTestId("relay-changes-row");
      expect(within(item).getByRole("button", { name: "Undo" })).toBeInTheDocument();
      expect(within(item).getByRole("button", { name: "Open" })).toBeInTheDocument();
    });

    it("calls onUndoRow with the row's change id", () => {
      const onUndoRow = vi.fn();
      render(
        <ChangesSummary
          summary={model([row({ changeId: "x9" })])}
          onOpen={vi.fn()}
          onUndoRow={onUndoRow}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(onUndoRow).toHaveBeenCalledExactlyOnceWith("x9");
    });

    it("disables the pending row's Undo and labels it Undoing", () => {
      render(
        <ChangesSummary
          summary={model([row({ changeId: "x9" })])}
          onOpen={vi.fn()}
          onUndoRow={vi.fn()}
          pendingChangeId="x9"
        />,
      );
      expect(screen.getByRole("button", { name: "Undoing" })).toBeDisabled();
    });

    it.each([
      ["undone", { undone: true }],
      ["not undoable", { undoable: false }],
    ])("hides Undo for a row that is %s", (_name, overrides) => {
      render(
        <ChangesSummary
          summary={model([row(overrides)])}
          onOpen={vi.fn()}
          onUndoRow={vi.fn()}
        />,
      );
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });

    it("hides Undo when no handler is given", () => {
      render(<ChangesSummary summary={model([row()])} onOpen={vi.fn()} />);
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
  });

  it.each(["request", "chain", "collection", "environment", "item"] as const)(
    "renders a %s row with an icon",
    (kind) => {
      const { container } = render(
        <ChangesSummary summary={model([row({ kind })])} onOpen={vi.fn()} />,
      );
      expect(container.querySelector("li svg")).not.toBeNull();
    },
  );
});
