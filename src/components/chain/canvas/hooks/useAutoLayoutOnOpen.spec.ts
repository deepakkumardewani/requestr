/** @vitest-environment happy-dom */

import type { Node } from "@xyflow/react";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChainStore } from "@/stores/useChainStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useAutoLayoutOnOpen } from "./useAutoLayoutOnOpen";

const { applyLayout, useAutoLayoutMock } = vi.hoisted(() => {
  const applyLayout = vi.fn();
  return { applyLayout, useAutoLayoutMock: vi.fn(() => applyLayout) };
});

vi.mock("./useAutoLayout", () => ({ useAutoLayout: useAutoLayoutMock }));

const makeNodes = (count: number): Node[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `n${i}`,
    position: { x: 0, y: 0 },
    data: {},
  }));

type Props = Parameters<typeof useAutoLayoutOnOpen>[0];

const baseProps = (overrides: Partial<Props> = {}): Props => ({
  chainId: "chain-1",
  nodes: makeNodes(2),
  edges: [],
  isRunning: false,
  setNodes: vi.fn(),
  onUpdateNodePosition: vi.fn(),
  ...overrides,
});

describe("useAutoLayoutOnOpen", () => {
  afterEach(cleanup);

  beforeEach(() => {
    applyLayout.mockClear();
    useAutoLayoutMock.mockClear();
    useSettingsStore.setState({ autoLayoutOnOpen: true, hydrated: true });
    useChainStore.setState({ hydrated: true });
  });

  it("lays out once when a chain with nodes is opened", () => {
    renderHook(() => useAutoLayoutOnOpen(baseProps()));
    expect(applyLayout).toHaveBeenCalledTimes(1);
  });

  it("requests a silent layout (no toast)", () => {
    renderHook(() => useAutoLayoutOnOpen(baseProps()));
    expect(useAutoLayoutMock).toHaveBeenCalledWith(
      expect.objectContaining({ chainId: "chain-1", silent: true }),
    );
  });

  it("does not lay out when the setting is off", () => {
    useSettingsStore.setState({ autoLayoutOnOpen: false });
    renderHook(() => useAutoLayoutOnOpen(baseProps()));
    expect(applyLayout).not.toHaveBeenCalled();
  });

  it("does not lay out before the chain store is hydrated", () => {
    useChainStore.setState({ hydrated: false });
    renderHook(() => useAutoLayoutOnOpen(baseProps()));
    expect(applyLayout).not.toHaveBeenCalled();
  });

  it("waits for settings to hydrate so a saved 'off' is respected", () => {
    useSettingsStore.setState({ hydrated: false });
    const { rerender } = renderHook((p: Props) => useAutoLayoutOnOpen(p), {
      initialProps: baseProps(),
    });
    expect(applyLayout).not.toHaveBeenCalled();
    useSettingsStore.setState({ autoLayoutOnOpen: false, hydrated: true });
    rerender(baseProps());
    expect(applyLayout).not.toHaveBeenCalled();
  });

  it("does not lay out while the chain is running", () => {
    renderHook(() => useAutoLayoutOnOpen(baseProps({ isRunning: true })));
    expect(applyLayout).not.toHaveBeenCalled();
  });

  it("does not lay out an empty chain", () => {
    renderHook(() => useAutoLayoutOnOpen(baseProps({ nodes: [] })));
    expect(applyLayout).not.toHaveBeenCalled();
  });

  it("does not re-run when the node count changes", () => {
    const { rerender } = renderHook((p: Props) => useAutoLayoutOnOpen(p), {
      initialProps: baseProps(),
    });
    rerender(baseProps({ nodes: makeNodes(5) }));
    expect(applyLayout).toHaveBeenCalledTimes(1);
  });

  it("runs after hydration finishes, then only once", () => {
    useChainStore.setState({ hydrated: false });
    const { rerender } = renderHook((p: Props) => useAutoLayoutOnOpen(p), {
      initialProps: baseProps(),
    });
    useChainStore.setState({ hydrated: true });
    rerender(baseProps());
    rerender(baseProps({ nodes: makeNodes(3) }));
    expect(applyLayout).toHaveBeenCalledTimes(1);
  });

  it("runs after a run finishes if it was running at open", () => {
    const { rerender } = renderHook((p: Props) => useAutoLayoutOnOpen(p), {
      initialProps: baseProps({ isRunning: true }),
    });
    expect(applyLayout).not.toHaveBeenCalled();
    rerender(baseProps({ isRunning: false }));
    expect(applyLayout).toHaveBeenCalledTimes(1);
  });

  it("runs again for a different chainId", () => {
    const { rerender } = renderHook((p: Props) => useAutoLayoutOnOpen(p), {
      initialProps: baseProps(),
    });
    rerender(baseProps({ chainId: "chain-2" }));
    expect(applyLayout).toHaveBeenCalledTimes(2);
  });
});
