import type { Chain } from "@/types/chain";

/**
 * Steps a user sees in a chain: request nodes plus blocks. The `start` block
 * is the entry marker, not a step, so it is excluded.
 */
export function chainStepCount(
  chain: Pick<Chain, "nodeIds" | "blocks">,
): number {
  const blocks = chain.blocks.filter((block) => block.type !== "start").length;
  return chain.nodeIds.length + blocks;
}
