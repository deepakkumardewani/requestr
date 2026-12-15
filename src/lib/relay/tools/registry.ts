import type { z } from "zod";
import { useRelayStore } from "@/stores/useRelayStore";
import { loadToolsFirstError } from "../capabilities";
import {
  getRelayChangeLog,
  latestPriorTurn,
  undoRemovalCount,
  type WriteContext,
} from "../changeLog";
import type { ContextChip } from "../chips";
import type { RelayPermissionMode } from "../permission";
import {
  DEFAULT_REDACT_CONTEXT,
  type RedactContext,
  redactDeep,
} from "../redact";
import type { StepLabel } from "../stepLabels";
import {
  createZustandStoreAccess,
  type EntityKind,
  type StoreAccess,
} from "../storeAccess";
import { capToolResult } from "../tokenBudget";
import { appSettingsTools } from "./appSettings";
import { backupTools } from "./backupTools";
import { requestsMatchingSelector } from "./bulkSelector";
import { catalogTools } from "./catalogTools";
import { chainWriteTools } from "./chainWrite";
import { changeTools } from "./changeTools";
import { collectionWriteTools } from "./collectionWrite";
import { compareTools } from "./compareTools";
import { describeGeneric } from "./describeGeneric";
import { destructiveTools } from "./destructive";
import { duplicateTools } from "./duplicateTools";
import { environmentWriteTools } from "./environmentWrite";
import { explainResponseTools } from "./explainResponse";
import { folderTools } from "./folderTools";
import { historyTools } from "./history";
import { importTools } from "./importTools";
import { loadToolsTools } from "./loadTools";
import { navigationTools } from "./navigationTools";
import type { NetworkPort } from "./network";
import { networkTools } from "./network";
import { chainNotFound, requestNotFound, resolveRequestId } from "./notFound";
import { queryDataTools } from "./queryData";
import { readHelperTools } from "./readHelpers";
import { requestWriteTools } from "./requestWrite";
import {
  approvalNeeded,
  isRelayToolName,
  RELAY_TOOL_SCHEMAS,
  type RelayToolInput,
  type RelayToolKind,
  type RelayToolName,
  registerCallCheck,
  registerSelectorCounter,
  registerUndoCounter,
} from "./schemas";
import { settingsWriteTools } from "./settingsWrite";
import { smartTools } from "./smart";
import { tabRequestTools } from "./tabRequests";
import { type DirtyTab, tabTools } from "./tabs";
import { uiTools } from "./ui";
import { readTools } from "./workspaceRead";

/** Every tool answers with this shape, success or not (SPEC section 5). */
export type ToolOutcome =
  | { ok: true; data: unknown }
  | { ok: false; error: string };

declare const approvalBrand: unique symbol;

/** Proof that the user pressed Approve; only `grantApproval` can make one. */
export type ApprovalToken = { readonly [approvalBrand]: true };

const grantedApprovals = new WeakSet<object>();

/** Called by the Approve path alone; a hand-built object is never accepted. */
export function grantApproval(): ApprovalToken {
  const token = Object.freeze({}) as ApprovalToken;
  grantedApprovals.add(token);
  return token;
}

function isGranted(token: ApprovalToken | undefined): boolean {
  return token !== undefined && grantedApprovals.has(token);
}

export const APPROVAL_REQUIRED = "approval required";

export type ToolContext = {
  store: StoreAccess;
  redact: RedactContext;
  /** Present only where changes may be applied; write tools fail without it. */
  write?: WriteContext;
  /** Confirm tools refuse to run without one (FR-42). */
  approval?: ApprovalToken;
  /** Network side effects, injected so tests can prove nothing is sent early. */
  network?: NetworkPort;
  /** Aborted when the user presses Stop. */
  signal?: AbortSignal;
  /** The option the user picked, for question tools. */
  selection?: string;
  /** Chips attached when the call runs; empty or absent means nothing is attached. */
  attached?: readonly ContextChip[];
  /** The user's approval mode when the call runs; absent means the default (review). */
  permissionMode?: RelayPermissionMode;
  /**
   * The tools enabled for this turn. Absent means every tool is allowed; when
   * present, a call outside it fails with `load_tools_first` (HH-M03).
   */
  enabledTools?: ReadonlySet<RelayToolName>;
  /** Text of the user's latest message, captured when the call arrived; `import_collection` reads its spec from here. */
  latestUserText?: string;
  /** Set when this `send_request` is past the per-turn send limit; it then fails without a card or a send. */
  sendCapReached?: boolean;
  /** Client-side navigation to an app route; absent where there is no router (tests, server). */
  navigate?: (href: string) => void;
};

export type ConfirmAction = "delete" | "send" | "run" | "bulkUpdate" | "change";

/**
 * What a Confirmation Card shows. Built from live store state, never from
 * model text, so an injected instruction cannot disguise the real target.
 */
export type ConfirmPreview = {
  action: ConfirmAction;
  /** Red for data loss, amber for side effects. */
  severity: "danger" | "caution";
  /** Real names of what is affected, in order, capped for display. */
  targets: string[];
  /** How many items are affected in total (can exceed `targets`). */
  count: number;
  /** Requests and folders inside the collections being deleted. */
  childCount?: number;
  method?: string;
  /** Host the request will really reach, after variables are resolved. */
  host?: string;
  /** Host this request was last sent to, when it differs from `host`. */
  previousHost?: string;
  hostDiffers?: boolean;
  environment?: string | null;
  /** Start node name for a partial chain run. */
  fromNode?: string;
  /** Steps the chain will run one after another. */
  stepCount?: number;
  /** Open tabs with unsaved edits that a delete would close (FR-133). */
  dirtyTabs?: DirtyTab[];
  /** Shown instead of names when a tool has no existing target to resolve. */
  stepLabel?: StepLabel;
  /** Full text the user must read before approving, shown verbatim (a script body). */
  detail?: string;
  /** The preview could not be built, so the card offers no Approve; `detail` says why. */
  blocked?: boolean;
};

/** What a card knows about the turn it belongs to, read from the stored thread so a reload shows what Approve will do. */
export type PreviewTurn = {
  /** Text of the user message that opened the turn. */
  userText?: string;
};

/** An id a tool input points at; rechecked against live state before the tool runs (FR-43). */
export type EntityRef = { kind: EntityKind; id: string };

export type ToolImpl<N extends RelayToolName> = {
  name: N;
  /** Ids in the input that must exist right now. */
  refs?: (input: RelayToolInput<N>) => EntityRef[];
  /**
   * Checks the input against live state before any card shows (L-06). A string
   * is the error the model sees. It must never reject: return null and let `run`
   * report instead. A Promise is awaited by the registry only.
   */
  validate?: (
    input: RelayToolInput<N>,
    context: ToolContext,
  ) => string | null | Promise<string | null>;
  /** The Confirmation Card payload; required for every tool that needs Approve. */
  describe?: (
    input: RelayToolInput<N>,
    store: StoreAccess,
    turn?: PreviewTurn,
  ) => ConfirmPreview;
  run: (
    input: RelayToolInput<N>,
    context: ToolContext,
  ) => ToolOutcome | Promise<ToolOutcome>;
};

export type AnyToolImpl = { [N in RelayToolName]: ToolImpl<N> }[RelayToolName];

export type RegisteredTool = {
  name: RelayToolName;
  kind: RelayToolKind;
  schema: z.ZodType;
  refs: (input: unknown) => EntityRef[];
  validate?: (
    input: unknown,
    context: ToolContext,
  ) => string | null | Promise<string | null>;
  describe?: (
    input: unknown,
    store: StoreAccess,
    turn?: PreviewTurn,
  ) => ConfirmPreview;
  run: (
    input: unknown,
    context: ToolContext,
  ) => ToolOutcome | Promise<ToolOutcome>;
};

export type ToolRegistry = ReadonlyMap<string, RegisteredTool>;

export function createRegistry(impls: readonly AnyToolImpl[]): ToolRegistry {
  return new Map(
    impls.map((impl) => {
      const definition = RELAY_TOOL_SCHEMAS[impl.name];
      const tool: RegisteredTool = {
        name: impl.name,
        kind: definition.kind,
        schema: definition.inputSchema,
        refs: (input) =>
          (impl.refs as ToolImpl<RelayToolName>["refs"])?.(input as never) ??
          [],
        validate: impl.validate
          ? (input, context) =>
              (
                impl.validate as NonNullable<
                  ToolImpl<RelayToolName>["validate"]
                >
              )(input as never, context)
          : undefined,
        describe: impl.describe
          ? (input, store, turn) =>
              (
                impl.describe as NonNullable<
                  ToolImpl<RelayToolName>["describe"]
                >
              )(input as never, store, turn)
          : undefined,
        run: (input, context) =>
          (impl.run as ToolImpl<RelayToolName>["run"])(input as never, context),
      };
      return [impl.name, tool];
    }),
  );
}

/**
 * The FR-46 choke point: every result is redacted, then size-capped, before
 * it can reach the model or the thread history.
 */
export function serializeResult(
  outcome: ToolOutcome,
  redact: RedactContext,
): ToolOutcome {
  return capToolResult(redactDeep(outcome, redact)) as ToolOutcome;
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
    .join("; ");
}

function findMissingRef(
  refs: readonly EntityRef[],
  store: StoreAccess,
): EntityRef | undefined {
  return refs.find((ref) => !store.exists(ref.kind, ref.id));
}

function describeMissing(ref: EntityRef, store: StoreAccess): string {
  if (ref.kind === "request") return requestNotFound(store, ref.id);
  if (ref.kind === "chain") return chainNotFound(store, ref.id);
  return `${ref.kind} not found: ${ref.id}`;
}

/** Swaps every string equal to `from`, so a corrected id reaches the tool wherever it was given. */
function replaceString<T>(value: T, from: string, to: string): T {
  if (value === from) return to as T;
  if (Array.isArray(value)) {
    return value.map((item) => replaceString(item, from, to)) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        replaceString(item, from, to),
      ]),
    ) as T;
  }
  return value;
}

async function runValidated(
  tool: RegisteredTool,
  rawInput: unknown,
  context: ToolContext,
): Promise<ToolOutcome> {
  const parsed = tool.schema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      error: `invalid input: ${describeIssues(parsed.error)}`,
    };
  }
  if (context.enabledTools && !context.enabledTools.has(tool.name)) {
    return { ok: false, error: loadToolsFirstError(tool.name) };
  }
  // Fail fast: a call that names nothing real never reaches a card (L-06).
  let input = parsed.data;
  const missing = findMissingRef(tool.refs(input), context.store);
  if (missing) {
    // An unambiguous prefix or exact name is the real request, so carry on.
    const resolved =
      missing.kind === "request"
        ? resolveRequestId(context.store, missing.id)
        : null;
    if (!resolved) {
      return { ok: false, error: describeMissing(missing, context.store) };
    }
    input = replaceString(input, missing.id, resolved);
  }
  try {
    const problem = await tool.validate?.(input, context);
    if (problem) return { ok: false, error: problem };
  } catch (error) {
    console.error("[relay] tool validation failed", { tool: tool.name, error });
    return { ok: false, error: "the tool failed unexpectedly" };
  }
  // In skip mode the explicit mode choice replaces the token; the mode never
  // comes from tool input.
  const needsApproval = approvalNeeded(
    tool.name,
    input,
    context.permissionMode,
  );
  if (needsApproval && !isGranted(context.approval)) {
    return { ok: false, error: APPROVAL_REQUIRED };
  }
  try {
    return await tool.run(input, context);
  } catch (error) {
    console.error("[relay] tool failed", { tool: tool.name, error });
    return { ok: false, error: "the tool failed unexpectedly" };
  }
}

/**
 * Validates input, rechecks ids against live stores, runs the tool and
 * serializes the result. Never throws: failures come back as `{ok:false}` so
 * the model can correct itself (FR-43).
 */
export async function executeTool(
  registry: ToolRegistry,
  name: string,
  rawInput: unknown,
  context: ToolContext,
): Promise<ToolOutcome> {
  const tool = isRelayToolName(name) ? registry.get(name) : undefined;
  const outcome: ToolOutcome = tool
    ? await runValidated(tool, rawInput, context)
    : { ok: false, error: `unknown tool: ${name}` };
  return serializeResult(outcome, context.redact);
}

/**
 * The Confirmation Card payload for a call that awaits Approve, or null when
 * the call is malformed, unknown or does not describe itself. Ids are looked
 * up in live state, so the card names the real item (AC-17).
 */
export function previewConfirmation(
  registry: ToolRegistry,
  name: string,
  rawInput: unknown,
  store: StoreAccess,
  turn?: PreviewTurn,
): ConfirmPreview | null {
  const tool = isRelayToolName(name) ? registry.get(name) : undefined;
  const parsed = tool?.schema.safeParse(rawInput);
  if (!tool || !parsed?.success) return null;
  if (findMissingRef(tool.refs(parsed.data), store)) return null;
  if (tool.describe) return tool.describe(parsed.data, store, turn);
  return tool.kind === "auto"
    ? describeGeneric(tool, parsed.data, store)
    : null;
}

export const relayToolRegistry: ToolRegistry = createRegistry([
  ...readTools,
  ...queryDataTools,
  ...appSettingsTools,
  ...settingsWriteTools,
  ...collectionWriteTools,
  ...chainWriteTools,
  ...requestWriteTools,
  ...tabRequestTools,
  ...environmentWriteTools,
  ...uiTools,
  ...navigationTools,
  ...backupTools,
  ...duplicateTools,
  ...folderTools,
  ...catalogTools,
  ...tabTools,
  ...destructiveTools,
  ...historyTools,
  ...loadToolsTools,
  ...networkTools,
  ...explainResponseTools,
  ...changeTools,
  ...importTools,
  ...smartTools,
  ...readHelperTools,
  ...compareTools,
]);

/** A selector's size decides the over-threshold approval, so it is read from live state. */
registerSelectorCounter(
  (selector) =>
    requestsMatchingSelector(createZustandStoreAccess(), selector).length,
);

/**
 * An undo's size decides the over-threshold approval, so it is read from the
 * cached log of the active thread. The call's own turn is unknown here, so the
 * larger of the two newest turns is counted (safe side); an empty cache is
 * unknown and asks.
 */
registerUndoCounter((changeId) => {
  const threadId = useRelayStore.getState().activeThreadId;
  const cached = getRelayChangeLog()
    .cachedViews()
    .filter((view) => view.threadId === threadId)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  if (cached.length === 0) return Number.POSITIVE_INFINITY;
  if (changeId) {
    const view = cached.find((item) => item.id === changeId);
    return view ? undoRemovalCount([view]) : Number.POSITIVE_INFINITY;
  }
  const newest = latestPriorTurn(cached, null);
  const previous = latestPriorTurn(cached, newest?.turnId ?? null);
  return Math.max(
    undoRemovalCount(newest?.changes ?? []),
    undoRemovalCount(previous?.changes ?? []),
  );
});

/** The card for a call is skipped when its ids are unknown or its sync check fails (L-06). */
registerCallCheck((name, input) => {
  const tool = isRelayToolName(name) ? relayToolRegistry.get(name) : undefined;
  if (!tool) return true;
  const store = createZustandStoreAccess();
  if (findMissingRef(tool.refs(input), store)) return false;
  // A Promise (a check still loading data) cannot be awaited here: the card
  // shows and the registry runs the check before the call.
  const checked = tool.validate?.(input, {
    store,
    redact: DEFAULT_REDACT_CONTEXT,
  });
  return typeof checked !== "string";
});
