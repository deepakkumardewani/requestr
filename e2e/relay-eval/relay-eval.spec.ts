import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import type { Page } from "@playwright/test";
import {
  RELAY_RATE_LIMIT_MAX,
  RELAY_RATE_LIMIT_WINDOW_SEC,
} from "../../src/lib/relay/constants";
import { RELAY_TOOL_SCHEMAS } from "../../src/lib/relay/tools/schemas";
import { allowUpstream502Log, expect, test } from "../fixtures/qa";
import { openRelay, sendMessage } from "../fixtures/relayE2eHelpers";
import { seedQaData } from "../fixtures/qaSeed";
import {
  evalWorkspaceSeed,
  EVAL_CASES,
  stepCounts,
  type EvalCase,
} from "./cases";

/**
 * Live eval: real model, real /api/relay/chat, no route mocking. Opt-in
 * (`bun run test:relay-eval`, needs the dev server and an API key).
 */
const CHAT_API = "/api/relay/chat";
const REPORT_DIR = "test-results/relay-eval";
const APPROVE_POLL_MS = 500;
const TURN_SLACK_MS = 60_000;
const SECOND_MS = 1000;
const PRESETS = ["fast", "balanced", "deep"] as const;
const PRESET_TRIGGER = "relay-reasoning-trigger";
const WORKSPACE_PATH = "/app";
const HTTP_OK_MAX = 299;
const HTTP_TOO_MANY_REQUESTS = 429;
const UI_SETTLE_MS = 10_000;
/** get-products (named by Verify) plus a longer turn, where preset differences outgrow noise. */
const PRESET_CASE_IDS = ["get-products", "login-chain"] as const;
const PRESET_RUNS = 3;
const PRESET_PREFIX = "preset-";
const SUMMARY_FILE = "presets-summary.json";

/**
 * Locally every request shares the guard's `ip:unknown` bucket, so turns are
 * spaced at the limiter's own rate (no window ever holds more than its max).
 * The state lives outside test-results: Playwright wipes that dir per run and
 * restarts the worker after a failure, while the Redis window spans both.
 */
const TURN_GAP_MS =
  (RELAY_RATE_LIMIT_WINDOW_SEC * SECOND_MS) / RELAY_RATE_LIMIT_MAX;
const PACER_FILE = path.join(tmpdir(), "relay-eval-pacer.json");

const WRITE_TOOL =
  /^(set_|update_|create_|delete_|rename_|move_|add_|connect_|bulk_|duplicate_|import_|clear_|generate_tests|run_chain|undo_change|persist_assertions|export_environment)/;
const KNOWN_TOOLS = new Set(Object.keys(RELAY_TOOL_SCHEMAS));

type StepMetrics = {
  status: number;
  /** Body of a non-2xx response (the guard's or the route's error JSON). */
  error?: string;
  reasoningChars: number;
  tools: string[];
  inputs: unknown[];
  text: string;
};

type CaseResult = {
  id: string;
  preset: string;
  steps: number;
  /** Steps that only called load_tools; reported, not charged to the budget. */
  loadToolsSteps: number;
  seconds: number;
  reasoningChars: number;
  tools: string[];
  finalText: string;
  problems: string[];
  /** What the finished turn shows: "Worked for Ns" and each "Thought for Ns". */
  ui: TimingLabels;
  /** Per model request, for reading the transcript behind a failure. */
  transcript: StepMetrics[];
};

type TimingLabels = { worked: string; thoughts: string[] };

type PacerState = { lastTurnAt: number; notBefore: number };

function readPacer(): PacerState {
  if (!existsSync(PACER_FILE)) return { lastTurnAt: 0, notBefore: 0 };
  return JSON.parse(readFileSync(PACER_FILE, "utf8")) as PacerState;
}

function writePacer(state: PacerState) {
  writeFileSync(PACER_FILE, JSON.stringify(state));
}

/** Waits until the next turn fits the guard's burst window, then claims the slot. */
async function paceTurn() {
  const state = readPacer();
  const readyAt = Math.max(state.lastTurnAt + TURN_GAP_MS, state.notBefore);
  const waitMs = readyAt - Date.now();
  // A rate-limit pause, not a UI wait: nothing on the page to poll for.
  if (waitMs > 0) await sleep(waitMs);
  writePacer({ ...state, lastTurnAt: Date.now() });
}

/** A 429's retry hint holds back the next case instead of cascading. */
function holdForRetryAfter(error: string) {
  let retryAfterSeconds: number | undefined;
  try {
    ({ retryAfterSeconds } = JSON.parse(error) as {
      retryAfterSeconds?: number;
    });
  } catch (parseError) {
    console.warn(`[relay-eval] 429 body is not JSON: ${error}`, parseError);
    return;
  }
  if (!retryAfterSeconds) return;
  writePacer({
    ...readPacer(),
    notBefore: Date.now() + retryAfterSeconds * SECOND_MS,
  });
}

/** Reads one SSE response body into the numbers the eval records. */
function readStep(status: number, body: string): StepMetrics {
  if (status > HTTP_OK_MAX) {
    return {
      status,
      error: body,
      reasoningChars: 0,
      tools: [],
      inputs: [],
      text: "",
    };
  }
  const metrics: StepMetrics = {
    status,
    reasoningChars: 0,
    tools: [],
    inputs: [],
    text: "",
  };
  for (const line of body.split("\n")) {
    if (!line.startsWith("data: ") || line.endsWith("[DONE]")) continue;
    const chunk = JSON.parse(line.slice("data: ".length)) as {
      type: string;
      delta?: string;
      toolName?: string;
      input?: unknown;
    };
    if (chunk.type === "reasoning-delta") {
      metrics.reasoningChars += chunk.delta?.length ?? 0;
    } else if (chunk.type === "text-delta") {
      metrics.text += chunk.delta ?? "";
    } else if (chunk.type === "tool-input-available" && chunk.toolName) {
      metrics.tools.push(chunk.toolName);
      metrics.inputs.push(chunk.input);
    }
  }
  return metrics;
}

/** Records every chat step and approves confirm cards until the turn ends. */
function trackTurn(page: Page) {
  const steps: StepMetrics[] = [];
  let lastFinishedAt = 0;
  page.on("response", async (response) => {
    if (!response.url().includes(CHAT_API)) return;
    const body = await response.text().catch(() => "");
    const step = readStep(response.status(), body);
    if (step.status === HTTP_TOO_MANY_REQUESTS) holdForRetryAfter(body);
    steps.push(step);
    lastFinishedAt = Date.now();
  });
  const approver = setInterval(() => {
    void page
      .getByTestId("relay-confirm-approve")
      .first()
      .click({ timeout: APPROVE_POLL_MS })
      .catch(() => undefined);
  }, APPROVE_POLL_MS);
  return {
    steps,
    done: () => {
      const last = steps.at(-1);
      if (!last) return false;
      // ask_user parks the turn until a human answers, so it ends the turn too.
      return (
        last.tools.length === 0 || last.tools.every((t) => t === "ask_user")
      );
    },
    finishedAt: () => lastFinishedAt,
    stop: () => clearInterval(approver),
  };
}

/** Opens the folded turn and reads its timing labels as the user sees them. */
async function readTimingLabels(page: Page): Promise<TimingLabels> {
  const group = page.getByTestId("relay-worked-group").last();
  await expect(group).toBeVisible({ timeout: UI_SETTLE_MS });
  const worked = (await group.innerText()).trim();
  await group.getByRole("button").first().click();
  const thoughts = await group
    .getByTestId("relay-reasoning")
    .getByTestId("relay-reasoning-label")
    .allInnerTexts();
  return { worked, thoughts: thoughts.map((label) => label.trim()) };
}

function httpProblems(steps: StepMetrics[]): string[] {
  return steps
    .filter((step) => step.status > HTTP_OK_MAX)
    .map((step) => `HTTP ${step.status} from ${CHAT_API}: ${step.error}`);
}

async function runCase(page: Page, evalCase: EvalCase, preset: string) {
  await paceTurn();
  if (evalCase.expectsUpstream502) allowUpstream502Log(page);
  const turn = trackTurn(page);
  const startedAt = Date.now();
  await sendMessage(page, evalCase.prompt);
  const budgetMs = evalCase.maxSeconds * SECOND_MS + TURN_SLACK_MS;
  let unfinished = false;
  try {
    await expect
      .poll(turn.done, { timeout: budgetMs, intervals: [APPROVE_POLL_MS] })
      .toBe(true);
  } catch {
    // Still reported: a turn that never ends is a finding, not a harness gap.
    unfinished = true;
  }
  turn.stop();
  const seconds = (turn.finishedAt() - startedAt) / SECOND_MS;
  const tools = turn.steps.flatMap((step) => step.tools);
  const finalText = turn.steps.at(-1)?.text ?? "";
  const problems = httpProblems(turn.steps);
  if (unfinished)
    problems.push(`turn did not finish within ${budgetMs / SECOND_MS}s`);
  // A text-only or ask_user-only turn has no worked tool steps, so no "Worked for" group.
  const ui =
    problems.length === 0 && tools.some((tool) => tool !== "ask_user")
      ? await readTimingLabels(page)
      : { worked: "", thoughts: [] };
  const { loadToolsSteps, budgeted: budgetedSteps } = stepCounts(turn.steps);
  const writes = tools.filter((tool) => WRITE_TOOL.test(tool));
  if (evalCase.readOnly && writes.length > 0) {
    problems.push(
      `write tools called on a read-only case: ${writes.join(", ")}`
    );
  }
  if (budgetedSteps > evalCase.maxSteps) {
    problems.push(
      `${budgetedSteps} steps (excluding ${loadToolsSteps} load_tools) over budget ${evalCase.maxSteps}`
    );
  }
  for (const [tool, max] of Object.entries(evalCase.maxToolCalls ?? {})) {
    const calls = tools.filter((name) => name === tool).length;
    if (calls > max) problems.push(`${calls} ${tool} calls over budget ${max}`);
  }
  if (seconds > evalCase.maxSeconds) {
    problems.push(`${seconds.toFixed(1)}s over budget ${evalCase.maxSeconds}s`);
  }
  const wrong = evalCase.check({ text: finalText, tools });
  if (wrong) problems.push(wrong);
  const unknown = tools.filter((tool) => !KNOWN_TOOLS.has(tool));
  if (unknown.length > 0) problems.push(`unknown tools: ${unknown.join(", ")}`);
  return {
    id: evalCase.id,
    preset,
    steps: turn.steps.length,
    loadToolsSteps,
    seconds,
    reasoningChars: turn.steps.reduce((n, s) => n + s.reasoningChars, 0),
    tools,
    finalText,
    problems,
    ui,
    transcript: turn.steps,
  } satisfies CaseResult;
}

function writeReport(
  result: CaseResult,
  name = `${result.id}-${result.preset}`
) {
  mkdirSync(REPORT_DIR, { recursive: true });
  writeFileSync(
    path.join(REPORT_DIR, `${name}.json`),
    JSON.stringify(result, null, 2)
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Median and spread per case and preset over every preset run on disk. */
function writePresetSummary() {
  if (!existsSync(REPORT_DIR)) return;
  const runs = readdirSync(REPORT_DIR)
    .filter((file) => file.startsWith(PRESET_PREFIX))
    .map(
      (file) =>
        JSON.parse(
          readFileSync(path.join(REPORT_DIR, file), "utf8")
        ) as CaseResult
    );
  const summary = PRESET_CASE_IDS.flatMap((id) =>
    PRESETS.map((preset) => {
      const mine = runs.filter((r) => r.id === id && r.preset === preset);
      const seconds = mine.map((r) => r.seconds);
      return {
        id,
        preset,
        runs: mine.length,
        medianSeconds: mine.length ? median(seconds) : null,
        minSeconds: mine.length ? Math.min(...seconds) : null,
        maxSeconds: mine.length ? Math.max(...seconds) : null,
        medianReasoningChars: mine.length
          ? median(mine.map((r) => r.reasoningChars))
          : null,
        ui: mine.map((r) => r.ui),
      };
    })
  );
  writeFileSync(
    path.join(REPORT_DIR, SUMMARY_FILE),
    JSON.stringify(summary, null, 2)
  );
}

function findCase(id: string): EvalCase {
  const evalCase = EVAL_CASES.find((c) => c.id === id);
  if (!evalCase) throw new Error(`${id} case missing`);
  return evalCase;
}

async function openWorkspace(page: Page) {
  await page.goto(WORKSPACE_PATH);
  await openRelay(page);
}

async function choosePreset(page: Page, preset: string) {
  await page.getByTestId(PRESET_TRIGGER).click();
  await page.getByTestId(`relay-reasoning-option-${preset}`).click();
}

test.describe("@relay-eval live Relay eval", () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(10 * 60 * SECOND_MS);
    await seedQaData(page, evalWorkspaceSeed());
    await openWorkspace(page);
  });

  for (const evalCase of EVAL_CASES) {
    test(`@relay-eval ${evalCase.id}`, async ({ page }) => {
      const result = await runCase(page, evalCase, "balanced");
      writeReport(result);
      expect(result.problems, JSON.stringify(result, null, 2)).toEqual([]);
    });
  }

  // Run-major order, so presets alternate and share the same API conditions.
  for (let run = 1; run <= PRESET_RUNS; run += 1) {
    for (const id of PRESET_CASE_IDS) {
      for (const preset of PRESETS) {
        test(`@relay-eval ${PRESET_PREFIX}${preset} ${id} run${run}`, async ({
          page,
        }) => {
          const evalCase = findCase(id);
          await choosePreset(page, preset);
          const result = await runCase(page, evalCase, preset);
          writeReport(result, `${PRESET_PREFIX}${preset}-${id}-run${run}`);
          const writes = result.tools.filter((t) => WRITE_TOOL.test(t));
          expect(httpProblems(result.transcript)).toEqual([]);
          if (evalCase.readOnly) expect(writes).toEqual([]);
        });
      }
    }
  }

  test.afterAll(writePresetSummary);
});
