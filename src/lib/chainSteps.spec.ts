import { describe, expect, it } from "vitest";
import type { Chain } from "@/types/chain";
import { chainStepCount } from "./chainSteps";

type StepSource = Pick<Chain, "nodeIds" | "blocks">;

const block = (id: string, type: string) => ({ id, type }) as never;

describe("chainStepCount", () => {
  it("is 0 for an empty chain", () => {
    expect(chainStepCount({ nodeIds: [], blocks: [] })).toBe(0);
  });

  it("does not count the start block", () => {
    const chain: StepSource = {
      nodeIds: [],
      blocks: [block("s", "start")],
    };
    expect(chainStepCount(chain)).toBe(0);
  });

  it("counts request nodes plus non-start blocks", () => {
    const chain: StepSource = {
      nodeIds: ["r1", "r2", "r3"],
      blocks: [block("s", "start"), block("d", "delay"), block("c", "condition")],
    };
    expect(chainStepCount(chain)).toBe(5);
  });

  it("counts nodes when there are no blocks", () => {
    expect(chainStepCount({ nodeIds: ["r1"], blocks: [] })).toBe(1);
  });
});
