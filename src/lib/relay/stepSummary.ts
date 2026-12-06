import type { ChangeOp, SummaryKind } from "./changesSummary";
import { type ReadSegmentKey, readSegmentFor } from "./stepLabels";

/** The op and noun of a successful change, e.g. deleted + chain; runs fold when both match. */
export type ChangeRunKey = { op: ChangeOp; kind: SummaryKind };

/** A run shorter than this keeps its individual cards. */
export const MIN_CHANGE_RUN = 3;

export type ReadSegment = { key: ReadSegmentKey; count: number };

/** A step that may fold into a run of same-op successful changes. */
export type SummarisableStep = {
  id: string;
  toolName?: string;
  change?: ChangeRunKey;
};

export type SummaryLine<Step extends SummarisableStep> =
  | { kind: "reads"; segments: ReadSegment[]; steps: Step[] }
  | { kind: "changes"; run: ChangeRunKey; steps: Step[] }
  | { kind: "step"; step: Step };

function addToSegments(
  segments: ReadSegment[],
  key: ReadSegmentKey,
): ReadSegment[] {
  const existing = segments.find((segment) => segment.key === key);
  if (!existing) return [...segments, { key, count: 1 }];
  return segments.map((segment) =>
    segment === existing ? { ...segment, count: segment.count + 1 } : segment,
  );
}

const sameRun = (a: ChangeRunKey, b: ChangeRunKey): boolean =>
  a.op === b.op && a.kind === b.kind;

/** Turns each run of MIN_CHANGE_RUN or more consecutive same-op changes into one line; shorter runs stay as steps. */
function foldChangeRuns<Step extends SummarisableStep>(
  lines: SummaryLine<Step>[],
): SummaryLine<Step>[] {
  const out: SummaryLine<Step>[] = [];
  let run: Step[] = [];
  const flush = () => {
    const key = run[0]?.change;
    if (key && run.length >= MIN_CHANGE_RUN) {
      out.push({ kind: "changes", run: key, steps: run });
    } else {
      out.push(
        ...run.map((step): SummaryLine<Step> => ({ kind: "step", step })),
      );
    }
    run = [];
  };
  for (const line of lines) {
    const key = line.kind === "step" ? line.step.change : undefined;
    if (line.kind === "step" && key) {
      if (run[0]?.change && !sameRun(run[0].change, key)) flush();
      run.push(line.step);
      continue;
    }
    flush();
    out.push(line);
  }
  flush();
  return out;
}

/**
 * Collapses each run of consecutive read steps into one line with per-class
 * counts ("Read 3 requests, searched 2 times"). Anything else, including a
 * write, stays its own line, and order is preserved. Labels are i18n keys.
 */
export function summariseSteps<Step extends SummarisableStep>(
  steps: readonly Step[],
): SummaryLine<Step>[] {
  const lines: SummaryLine<Step>[] = [];
  for (const step of steps) {
    const key = step.toolName ? readSegmentFor(step.toolName) : null;
    const last = lines.at(-1);
    if (key && last?.kind === "reads") {
      last.segments = addToSegments(last.segments, key);
      last.steps.push(step);
    } else if (key) {
      lines.push({
        kind: "reads",
        segments: [{ key, count: 1 }],
        steps: [step],
      });
    } else {
      lines.push({ kind: "step", step });
    }
  }
  return foldChangeRuns(lines);
}
