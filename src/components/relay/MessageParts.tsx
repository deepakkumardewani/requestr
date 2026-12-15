"use client";

import type { UIMessage } from "ai";
import { createContext, memo, useContext } from "react";
import { isToolAwaiting, type ToolResolution } from "@/hooks/useRelayChat";
import { askStateFromPart } from "@/lib/relay/askUserState";
import {
  type ChangeGroup,
  changeIdsOfMessage,
  groupChanges,
} from "@/lib/relay/changeGroups";
import { type ChangeView, getRelayChangeLog } from "@/lib/relay/changeLog";
import { buildChangesSummary } from "@/lib/relay/changesSummary";
import { type ChangeRunKey, summariseSteps } from "@/lib/relay/stepSummary";
import { createZustandStoreAccess } from "@/lib/relay/storeAccess";
import {
  readTurnTiming,
  resolveTurnLabel,
  type TurnTiming,
} from "@/lib/relay/timing";
import {
  type PreviewTurn,
  previewConfirmation,
  relayToolRegistry,
} from "@/lib/relay/tools/registry";
import {
  IMPORT_CANCELLED_ERROR,
  RELAY_TOOL_SCHEMAS,
  USER_DECLINED_ERROR,
} from "@/lib/relay/tools/schemas";
import { isCloseTabsTool, previewCloseTabs } from "@/lib/relay/tools/tabs";
import { useRelayStore } from "@/stores/useRelayStore";
import { AskUserCard } from "./AskUserCard";
import { ChangeCard, readChangeOutput, useChangeViews } from "./ChangeCard";
import { ChangeGroupCard } from "./ChangeGroupCard";
import { CloseTabsConfirmCard } from "./CloseTabsConfirmCard";
import { ConfirmCard, DeclinedNote } from "./ConfirmCard";
import { confirmRiskFor } from "./confirmRisk";
import { ExportBackupConfirm } from "./ExportBackupConfirm";
import { ImportBackupConfirm } from "./ImportBackupConfirm";
import { ReasoningBlock } from "./ReasoningBlock";
import { RelayMarkdown } from "./RelayMarkdown";
import { ResponseBodiesProvider } from "./ResponseBodiesContext";
import { isToolPart, ToolRow, type ToolRowPart } from "./ToolRow";
import { TurnChangeBar } from "./TurnChangeBar";
import {
  ChangesRunLine,
  MIN_STEP_SECONDS_SHOWN,
  ReadsLine,
  WorkedGroup,
} from "./WorkedGroup";

type ResolveTool = (toolCallId: string, resolution: ToolResolution) => void;
type MessagePart = UIMessage["parts"][number];

/** The tool call id, or undefined for parts that carry none. */
function callIdOf(part: ToolRowPart): string | undefined {
  return "toolCallId" in part ? String(part.toolCallId) : undefined;
}

const TOOL_PART_PREFIX = "tool-";

/** The user text a card previews against: the stored turn's, never a live module value. */
const TurnUserTextContext = createContext<string>("");

type ToolOutput = {
  ok?: unknown;
  error?: unknown;
  autoDeclined?: unknown;
  data?: unknown;
};

function outputOf(part: ToolRowPart): ToolOutput {
  return part.state === "output-available" && part.output
    ? (part.output as ToolOutput)
    : {};
}

/**
 * The card for a call that waits on, or was answered by, the user; null for
 * every other tool, which renders as a row or a Change Card.
 */
function promptCard(
  part: ToolRowPart,
  callId: string,
  onResolve: ResolveTool,
  turn: PreviewTurn,
) {
  const name = part.type.slice(TOOL_PART_PREFIX.length);
  const output = outputOf(part);
  if (
    output.ok === false &&
    (output.error === USER_DECLINED_ERROR ||
      output.error === IMPORT_CANCELLED_ERROR)
  ) {
    return <DeclinedNote automatic={output.autoDeclined === true} />;
  }
  if (name === "ask_user") {
    const ask = RELAY_TOOL_SCHEMAS.ask_user.inputSchema.safeParse(part.input);
    if (!ask.success) return null;
    const choice = (output.data as { choice?: unknown } | undefined)?.choice;
    const pending = part.state === "input-available";
    if (!pending && typeof choice !== "string") return null;
    return (
      <AskUserCard
        question={ask.data.question}
        options={ask.data.options}
        settled={askStateFromPart(pending, part.output)}
        onChoose={(picked) =>
          onResolve(callId, { kind: "answer", choice: picked })
        }
      />
    );
  }
  if (
    part.state !== "input-available" ||
    !isToolAwaiting(callId, name, part.input)
  ) {
    return null;
  }
  if (isCloseTabsTool(name)) {
    return (
      <CloseTabsConfirmCard
        preview={previewCloseTabs(name, part.input as object)}
        onChoose={(choice) => onResolve(callId, { kind: "answer", choice })}
        onCancel={() => onResolve(callId, { kind: "decline" })}
      />
    );
  }
  const preview = previewConfirmation(
    relayToolRegistry,
    name,
    part.input,
    createZustandStoreAccess(),
    turn,
  );
  if (!preview) return null;
  if (preview.dirtyTabs?.length) {
    // FR-133: a delete or edit that touches unsaved tabs asks the FR-131 question first.
    const deleting = preview.action === "delete";
    return (
      <CloseTabsConfirmCard
        editing={!deleting}
        preview={{ dirty: preview.dirtyTabs, pinnedKept: 0, deleting }}
        onChoose={(choice) =>
          onResolve(callId, { kind: "answer", choice, approve: true })
        }
        onCancel={() => onResolve(callId, { kind: "decline" })}
      />
    );
  }
  const onApprove = () => onResolve(callId, { kind: "approve" });
  const onDecline = () => onResolve(callId, { kind: "decline" });
  if (name === "export_backup") {
    const parsed = RELAY_TOOL_SCHEMAS.export_backup.inputSchema.safeParse(
      part.input,
    );
    if (parsed.success) {
      return (
        <ExportBackupConfirm
          preview={preview}
          input={parsed.data}
          onApprove={onApprove}
          onDecline={onDecline}
        />
      );
    }
  }
  if (name === "import_backup") {
    return (
      <ImportBackupConfirm
        preview={preview}
        toolCallId={callId}
        onApprove={onApprove}
        onDecline={onDecline}
      />
    );
  }
  return (
    <ConfirmCard
      preview={preview}
      approveDisabled={preview.blocked}
      risk={confirmRiskFor(name, part.input, preview)}
      onApprove={onApprove}
      onDecline={onDecline}
    />
  );
}

/**
 * Where a grouped change renders: the first member shows the group card, the
 * other members show nothing. Changes absent from the map are plain cards.
 */
type GroupSlots = Map<string, ChangeGroup | null>;

function slotsOf(groups: readonly ChangeGroup[]): GroupSlots {
  const slots: GroupSlots = new Map();
  for (const group of groups) {
    for (const [position, id] of group.changeIds.entries()) {
      slots.set(id, position === 0 ? group : null);
    }
  }
  return slots;
}

type ToolPartProps = {
  part: ToolRowPart;
  onResolve: ResolveTool;
  slots: GroupSlots;
  seconds?: number;
  changesAnchor?: string;
};

/** One tool part as its prompt card, Change Card, group card or plain row. */
function ToolPart({
  part,
  onResolve,
  slots,
  seconds,
  changesAnchor,
}: ToolPartProps) {
  const callId = callIdOf(part) ?? "";
  const userText = useContext(TurnUserTextContext);
  const prompt = promptCard(part, callId, onResolve, { userText });
  if (prompt) return <div data-testid="relay-prompt-card">{prompt}</div>;
  const change = readChangeOutput(part);
  if (!change) {
    return (
      <ToolRow part={part} seconds={seconds} changesAnchor={changesAnchor} />
    );
  }
  if (!slots.has(change.changeId)) return <ChangeCard change={change} />;
  const group = slots.get(change.changeId);
  return group ? <ChangeGroupCard group={group} /> : null;
}

type ToolPartEntry = { part: ToolRowPart; index: number };

type PartBlock =
  | { kind: "text"; text: string; key: string }
  | {
      kind: "thought";
      key: string;
      stepId: string;
      text: string;
      streaming: boolean;
    }
  | { kind: "tools"; parts: ToolPartEntry[]; key: string };

/** Groups parts in stream order: one block per text part, one per run of tool parts. */
function toBlocks(parts: readonly MessagePart[]): PartBlock[] {
  const blocks: PartBlock[] = [];
  parts.forEach((part, index) => {
    if (part.type === "text") {
      if (part.text)
        blocks.push({ kind: "text", text: part.text, key: `t${index}` });
      return;
    }
    if (part.type === "reasoning") {
      if (!part.text.trim()) return;
      blocks.push({
        kind: "thought",
        key: `r${index}`,
        stepId: `p${index}`,
        text: part.text,
        streaming: part.state === "streaming",
      });
      return;
    }
    if (!isToolPart(part)) return;
    const last = blocks.at(-1);
    if (last?.kind === "tools") {
      last.parts.push({ part, index });
      return;
    }
    blocks.push({ kind: "tools", parts: [{ part, index }], key: `g${index}` });
  });
  return blocks;
}

const toolStepId = (part: ToolRowPart): string => `t:${callIdOf(part)}`;

/** Whole seconds each finished step took, by step id. */
function stepSecondsOf(turn: TurnTiming | undefined): Map<string, number> {
  const seconds = new Map<string, number>();
  for (const step of turn?.steps ?? []) {
    if (step.endedAt === undefined) continue;
    seconds.set(step.id, Math.floor((step.endedAt - step.startedAt) / 1000));
  }
  return seconds;
}

/** The duration worth showing: always for a thought, else only from a second up. */
const shownSeconds = (seconds: number | undefined): number | undefined =>
  seconds !== undefined && seconds >= MIN_STEP_SECONDS_SHOWN
    ? seconds
    : undefined;

/** A failed call stays its own line so the failure is never folded into a count. */
const isFailedCall = (part: ToolRowPart): boolean =>
  part.state === "output-error" || outputOf(part).ok === false;

type ChangeRuns = Map<string, ChangeRunKey>;

/**
 * The op and noun of each change that may fold into a run in the Worked trail:
 * single-entity, grouped-free changes. Batch edits and changes that still need
 * a value keep their own card.
 */
function foldableChanges(
  views: readonly ChangeView[],
  slots: GroupSlots,
): ChangeRuns {
  const store = createZustandStoreAccess();
  const runs: ChangeRuns = new Map();
  for (const view of views) {
    if (slots.has(view.id)) continue;
    const rows = buildChangesSummary([view], store).rows;
    if (rows.length !== 1) continue;
    runs.set(view.id, { op: rows[0].op, kind: rows[0].kind });
  }
  return runs;
}

/** A successful change's run key, or undefined for failures, prompts and changes that need a value. */
function changeRunOf(
  part: ToolRowPart,
  runs: ChangeRuns,
): ChangeRunKey | undefined {
  const change = readChangeOutput(part);
  if (!change || change.needsValue.length > 0) return undefined;
  return runs.get(change.changeId);
}

const CHANGES_ANCHOR_PREFIX = "relay-turn-changes-";

type MessagePartsProps = {
  message: UIMessage;
  turnId: string;
  /** Text of the user message that opened this turn; import cards preview it. */
  turnUserText?: string;
  /** False while this message is still being generated. */
  settled: boolean;
  onResolveTool: ResolveTool;
};

function hasPendingCard(parts: readonly MessagePart[]): boolean {
  return parts.filter(isToolPart).some((part) => {
    const name = part.type.slice(TOOL_PART_PREFIX.length);
    return (
      part.state === "input-available" &&
      isToolAwaiting(callIdOf(part) ?? "", name, part.input)
    );
  });
}

type BlocksProps = {
  blocks: PartBlock[];
  slots: GroupSlots;
  seconds: Map<string, number>;
  onResolve: ResolveTool;
  changesAnchor?: string;
  /** Change runs the Worked trail may fold; only GroupBlocks reads it. */
  runs?: ChangeRuns;
};

/** The blocks as the live stream shows them: each text, run of tool calls and card where its part is. */
function LiveBlocks({
  blocks,
  slots,
  seconds,
  onResolve,
  changesAnchor,
}: BlocksProps) {
  return blocks.map((block) => {
    if (block.kind === "thought") {
      return (
        <ReasoningBlock
          key={block.key}
          text={block.text}
          streaming={block.streaming}
          seconds={seconds.get(block.stepId)}
        />
      );
    }
    if (block.kind === "text") {
      return <RelayMarkdown key={block.key} text={block.text} />;
    }
    return (
      <div
        key={block.key}
        data-testid="relay-tool-group"
        className="flex min-w-0 flex-col gap-1"
      >
        {block.parts.map(({ part, index }) => (
          <ToolPart
            // The part index only breaks ties for calls without an id.
            key={callIdOf(part) ?? index}
            part={part}
            onResolve={onResolve}
            slots={slots}
            seconds={shownSeconds(seconds.get(toolStepId(part)))}
            changesAnchor={changesAnchor}
          />
        ))}
      </div>
    );
  });
}

/** The blocks inside an expanded group: consecutive reads collapse into one line (CONV-04). */
function GroupBlocks({
  blocks,
  slots,
  seconds,
  onResolve,
  changesAnchor,
  runs,
}: BlocksProps) {
  return blocks.map((block) => {
    if (block.kind === "text") {
      return <RelayMarkdown key={block.key} text={block.text} />;
    }
    if (block.kind === "thought") {
      return (
        <ReasoningBlock
          key={block.key}
          text={block.text}
          streaming={false}
          seconds={seconds.get(block.stepId)}
        />
      );
    }
    const lines = summariseSteps(
      block.parts.map((entry) => ({
        id: toolStepId(entry.part),
        toolName: isFailedCall(entry.part)
          ? undefined
          : entry.part.type.slice(TOOL_PART_PREFIX.length),
        change: runs ? changeRunOf(entry.part, runs) : undefined,
        entry,
      })),
    );
    return (
      <div
        key={block.key}
        data-testid="relay-tool-group"
        className="flex min-w-0 flex-col gap-1"
      >
        {lines.map((line) => {
          if (line.kind === "step") {
            const { entry } = line.step;
            return (
              <ToolPart
                key={callIdOf(entry.part) ?? entry.index}
                part={entry.part}
                onResolve={onResolve}
                slots={slots}
                seconds={shownSeconds(seconds.get(line.step.id))}
                changesAnchor={changesAnchor}
              />
            );
          }
          const total = line.steps.reduce(
            (sum, step) => sum + (seconds.get(step.id) ?? 0),
            0,
          );
          if (line.kind === "changes") {
            return (
              <ChangesRunLine
                key={line.steps[0].id}
                run={line.run}
                count={line.steps.length}
                seconds={shownSeconds(total)}
              />
            );
          }
          return (
            <ReadsLine
              key={line.steps[0].id}
              segments={line.segments}
              seconds={shownSeconds(total)}
            />
          );
        })}
      </div>
    );
  });
}

/**
 * An assistant message. While its turn runs, each text part, run of tool
 * calls and prompt card sits where its part does, so a card never jumps above
 * the text that introduced it. Once the turn is over, every step folds into one
 * "Worked for" row and only the final answer stays visible (CONV-03). Keys are
 * part indexes, which never shift while streaming.
 */
/** A message's parts, with its response bodies available to its code blocks. */
export const MessageParts = memo(function MessageParts(
  props: MessagePartsProps,
) {
  return (
    <ResponseBodiesProvider parts={props.message.parts}>
      <TurnUserTextContext.Provider value={props.turnUserText ?? ""}>
        <MessagePartsContent {...props} />
      </TurnUserTextContext.Provider>
    </ResponseBodiesProvider>
  );
});

function MessagePartsContent({
  message,
  turnId,
  settled,
  onResolveTool,
}: MessagePartsProps) {
  const live = useRelayStore((s) => s.liveTurn?.messageId === message.id);
  const changeIds = changeIdsOfMessage(message);
  const changeViews = useChangeViews(getRelayChangeLog(), changeIds);
  const slots = slotsOf(
    groupChanges(changeViews).flatMap((item) =>
      item.kind === "group" ? item : [],
    ),
  );
  const blocks = toBlocks(message.parts);
  const turn = readTurnTiming(message.metadata);
  const seconds = stepSecondsOf(turn);
  const lastBlock = blocks.at(-1);
  const answer = lastBlock?.kind === "text" ? lastBlock : null;
  const steps = answer ? blocks.slice(0, -1) : blocks;
  const folded =
    settled &&
    !live &&
    !hasPendingCard(message.parts) &&
    steps.some((block) => block.kind === "tools");
  // An interrupted row links here, so it only exists when the turn logged changes.
  const changesAnchor =
    changeIds.length > 0 ? `${CHANGES_ANCHOR_PREFIX}${message.id}` : undefined;
  const changeBar = changesAnchor ? (
    <div id={changesAnchor}>
      <TurnChangeBar turnId={turnId} changeIds={changeIds} settled={settled} />
    </div>
  ) : null;

  if (!folded) {
    return (
      <>
        <LiveBlocks
          blocks={blocks}
          slots={slots}
          seconds={seconds}
          onResolve={onResolveTool}
          changesAnchor={changesAnchor}
        />
        {changeBar}
      </>
    );
  }
  return (
    <>
      <WorkedGroup label={resolveTurnLabel(turn)}>
        <GroupBlocks
          blocks={steps}
          slots={slots}
          seconds={seconds}
          onResolve={onResolveTool}
          changesAnchor={changesAnchor}
          runs={foldableChanges(changeViews, slots)}
        />
      </WorkedGroup>
      {answer ? <RelayMarkdown text={answer.text} /> : null}
      {changeBar}
    </>
  );
}
