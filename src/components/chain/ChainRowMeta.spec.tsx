/** @vitest-environment happy-dom */

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ABSOLUTE_DATE_TIME_FORMAT } from "@/lib/formatEntityDate";
import { ChainRowMeta } from "./ChainRowMeta";
import { RelativeNowProvider } from "./RelativeNowProvider";

const dateTime = vi.fn(
  (date: number, _opts?: unknown) => `ABS:${new Date(date).toISOString()}`,
);

vi.mock("next-intl", () => {
  const t = (key: string, values?: { count?: number }) =>
    key === "rowStepCount" ? `${values?.count} steps` : key;
  t.rich = (
    key: string,
    values: { time: () => ReactNode },
  ): ReactNode => (
    <>
      Created {values.time()}
    </>
  );
  return {
    useTranslations: () => t,
    useFormatter: () => ({
      relativeTime: (date: number, now: number) =>
        `${Math.round((now - date) / 1000)}s ago`,
      dateTime: (date: number, opts: unknown) => dateTime(date, opts),
    }),
  };
});

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({
    render,
    children,
  }: {
    render: React.ReactElement<Record<string, unknown>>;
    children: ReactNode;
  }) => <render.type {...render.props}>{children}</render.type>,
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <div data-testid="tooltip">{children}</div>
  ),
}));

const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);

function renderMeta(createdAt: number | undefined, nodeIds: string[] = []) {
  return render(
    <RelativeNowProvider>
      <ChainRowMeta chain={{ createdAt, nodeIds, blocks: [] }} />
    </RelativeNowProvider>,
  );
}

describe("ChainRowMeta", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    dateTime.mockClear();
  });

  function freezeNow() {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  }

  it("shows created time and step count for a valid createdAt", () => {
    freezeNow();
    renderMeta(NOW - 30_000, ["a", "b", "c"]);

    expect(screen.getByText("30s ago").tagName).toBe("TIME");
    expect(screen.getByText(/3 steps/)).toBeInTheDocument();
  });

  it.each([
    ["undefined", undefined],
    ["zero", 0],
    ["NaN", Number.NaN],
    ["far future", NOW + 10 * 24 * 60 * 60 * 1000],
  ])("shows only the step count when createdAt is %s", (_label, createdAt) => {
    freezeNow();
    const { container } = renderMeta(createdAt, ["a"]);

    expect(container).toHaveTextContent("1 steps");
    expect(container.querySelector("time")).toBeNull();
    expect(container.textContent).not.toMatch(/1970|NaN|Invalid/);
  });

  it.each([0, 1, 7])("passes step count %i to the translation", (count) => {
    freezeNow();
    renderMeta(undefined, Array.from({ length: count }, (_, i) => `n${i}`));

    expect(screen.getByText(`${count} steps`)).toBeInTheDocument();
  });

  it("makes the date focusable so the tooltip opens on keyboard focus", () => {
    freezeNow();
    renderMeta(NOW - 5_000);

    const time = screen.getByText("5s ago");
    expect(time).toHaveAttribute("tabindex", "0");
    time.focus();
    expect(time).toHaveFocus();
  });

  it("formats the exact date through next-intl with the shared format", () => {
    freezeNow();
    renderMeta(NOW - 5_000);

    expect(screen.getByTestId("tooltip")).toHaveTextContent(
      `ABS:${new Date(NOW - 5_000).toISOString()}`,
    );
    expect(dateTime).toHaveBeenCalledWith(
      NOW - 5_000,
      ABSOLUTE_DATE_TIME_FORMAT,
    );
  });

  it("clamps a small future skew to now", () => {
    freezeNow();
    renderMeta(NOW + 3 * 60_000);

    expect(screen.getByText("0s ago")).toBeInTheDocument();
  });
});
