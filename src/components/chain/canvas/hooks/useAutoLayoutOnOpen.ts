import type { Edge, Node } from "@xyflow/react";
import type { Dispatch, SetStateAction } from "react";
import { useEffect, useRef } from "react";
import { useChainStore } from "@/stores/useChainStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useAutoLayout } from "./useAutoLayout";

type UseAutoLayoutOnOpenParams = {
  chainId: string;
  nodes: Node[];
  edges: Edge[];
  isRunning: boolean;
  setNodes: Dispatch<SetStateAction<Node[]>>;
  onUpdateNodePosition: (nodeId: string, pos: { x: number; y: number }) => void;
};

/**
 * Lays out the canvas once each time a chain is opened (sidebar, URL or Relay
 * all land on /chain/[id]). Later node adds never re-run it.
 */
export function useAutoLayoutOnOpen({
  chainId,
  nodes,
  edges,
  isRunning,
  setNodes,
  onUpdateNodePosition,
}: UseAutoLayoutOnOpenParams) {
  const enabled = useSettingsStore((s) => s.autoLayoutOnOpen);
  // Both stores load from IndexedDB in parallel; reading the default setting early would override the user's choice.
  const settingsHydrated = useSettingsStore((s) => s.hydrated);
  const hydrated = useChainStore((s) => s.hydrated);
  const layoutedChainId = useRef<string | null>(null);
  const applyLayout = useAutoLayout({
    chainId,
    nodes,
    edges,
    setNodes,
    onUpdateNodePosition,
    silent: true,
  });

  useEffect(() => {
    if (
      !enabled ||
      !settingsHydrated ||
      !hydrated ||
      isRunning ||
      nodes.length === 0
    )
      return;
    if (layoutedChainId.current === chainId) return;
    layoutedChainId.current = chainId;
    applyLayout();
  }, [
    enabled,
    settingsHydrated,
    hydrated,
    isRunning,
    nodes.length,
    chainId,
    applyLayout,
  ]);
}
