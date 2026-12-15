/** @vitest-environment happy-dom */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ABSOLUTE_DATE_TIME_FORMAT } from "@/lib/formatEntityDate";
import { EntityMetaTooltip } from "./EntityMetaTooltip";

const dateTime = vi.fn(
  (date: number, _opts?: unknown) => `ABS:${new Date(date).toISOString()}`,
);

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values: { date: string }) =>
    `${key}:${values.date}`,
  useFormatter: () => ({
    dateTime: (date: number, opts: unknown) => dateTime(date, opts),
  }),
}));

const CREATED = Date.UTC(2026, 0, 1, 12, 0, 0);
const UPDATED = Date.UTC(2026, 0, 2, 12, 0, 0);

type Props = Partial<React.ComponentProps<typeof EntityMetaTooltip>> & {
  onClick?: () => void;
  onContextMenu?: () => void;
};

function setup({ onClick, onContextMenu, ...props }: Props) {
  return render(
    <TooltipProvider delay={0}>
      <EntityMetaTooltip
        render={
          <div
            role="button"
            tabIndex={0}
            onClick={onClick}
            onContextMenu={onContextMenu}
          />
        }
        {...props}
      >
        Row label
      </EntityMetaTooltip>
    </TooltipProvider>,
  );
}

async function hoverRow() {
  await userEvent.hover(screen.getByRole("button"));
}

describe("EntityMetaTooltip", () => {
  afterEach(() => {
    cleanup();
    dateTime.mockClear();
  });

  it("shows created and updated dates on hover", async () => {
    setup({ createdAt: CREATED, updatedAt: UPDATED });
    await hoverRow();

    const created = `entityCreated:ABS:${new Date(CREATED).toISOString()}`;
    const updated = `entityUpdated:ABS:${new Date(UPDATED).toISOString()}`;
    expect(await screen.findByText(created)).toBeInTheDocument();
    expect(screen.getByText(updated)).toBeInTheDocument();
    expect(dateTime).toHaveBeenCalledWith(CREATED, ABSOLUTE_DATE_TIME_FORMAT);
  });

  it("opens on keyboard focus", async () => {
    setup({ createdAt: CREATED });
    screen.getByRole("button").focus();

    expect(
      await screen.findByText(/^entityCreated:/),
    ).toBeInTheDocument();
  });

  it("hides updated when it equals created", async () => {
    setup({ createdAt: CREATED, updatedAt: CREATED });
    await hoverRow();

    await screen.findByText(/^entityCreated:/);
    expect(screen.queryByText(/^entityUpdated:/)).toBeNull();
  });

  it("hides updated when it is missing or invalid", async () => {
    setup({ createdAt: CREATED, updatedAt: 0 });
    await hoverRow();

    await screen.findByText(/^entityCreated:/);
    expect(screen.queryByText(/^entityUpdated:/)).toBeNull();
  });

  it("shows only updated when created is missing", async () => {
    setup({ updatedAt: UPDATED });
    await hoverRow();

    await screen.findByText(/^entityUpdated:/);
    expect(screen.queryByText(/^entityCreated:/)).toBeNull();
  });

  it.each([
    ["no timestamps", {}],
    ["zero timestamps", { createdAt: 0, updatedAt: 0 }],
    ["NaN timestamps", { createdAt: Number.NaN, updatedAt: Number.NaN }],
  ])("renders no tooltip with %s", async (_label, timestamps) => {
    setup(timestamps);
    await hoverRow();

    expect(screen.getByRole("button")).toHaveTextContent("Row label");
    expect(screen.queryByText(/^entity(Created|Updated):/)).toBeNull();
  });

  it("lets pointer events through to the row below the open tooltip", async () => {
    setup({ createdAt: CREATED });
    await hoverRow();

    const popup = (await screen.findByText(/^entityCreated:/)).closest(
      '[data-slot="tooltip-content"]',
    );
    expect(popup).toHaveClass("pointer-events-none");
    expect(popup?.parentElement).toHaveClass("pointer-events-none");
  });

  it("closes when the pointer leaves the row", async () => {
    setup({ createdAt: CREATED });
    await hoverRow();
    await screen.findByText(/^entityCreated:/);

    await userEvent.unhover(screen.getByRole("button"));

    await waitFor(() =>
      expect(screen.queryByText(/^entityCreated:/)).toBeNull(),
    );
  });

  it("stays closed while suppressed", async () => {
    setup({ createdAt: CREATED, suppressed: true });
    await hoverRow();
    screen.getByRole("button").focus();

    expect(screen.queryByText(/^entityCreated:/)).toBeNull();
  });

  it("still fires click and context menu on the row", async () => {
    const onClick = vi.fn();
    const onContextMenu = vi.fn();
    setup({ createdAt: CREATED, onClick, onContextMenu });
    const row = screen.getByRole("button");

    await userEvent.click(row);
    fireEvent.contextMenu(row);

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onContextMenu).toHaveBeenCalledTimes(1);
  });

  it("still fires click and context menu when there is no tooltip", async () => {
    const onClick = vi.fn();
    const onContextMenu = vi.fn();
    setup({ onClick, onContextMenu });
    const row = screen.getByRole("button");

    await userEvent.click(row);
    fireEvent.contextMenu(row);

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onContextMenu).toHaveBeenCalledTimes(1);
  });
});
