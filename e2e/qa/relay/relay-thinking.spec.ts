import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures/qa";
import { openRelay, sendMessage } from "../../fixtures/relayE2eHelpers";
import { dumpIdbStore } from "../../fixtures/relayV2Helpers";
import {
  installRelayRoutes,
  type RelayGate,
  startRelayGate,
} from "../../fixtures/relayRoutes";

const WORKSPACE_PATH = "/app";
const REASONING_ID = "qa-think-1";
const TEXT_ID = "qa-think-text-1";
const REASONING_FIRST = "Weighing which folder holds the auth requests";
const REASONING_SECOND = "so the answer can name it";
const ANSWER = "The auth requests live in the Auth folder.";
const THREADS_STORE = "relay_threads";
const THOUGHT_LABEL = /^Thought for (\d+s|<1s)$/;

const reasoning = (page: Page) => page.getByTestId("relay-reasoning");
const reasoningLabel = (page: Page) => page.getByTestId("relay-reasoning-label");
const reasoningBody = (page: Page) => page.getByTestId("relay-reasoning-body");
const toggle = (page: Page) => reasoning(page).getByRole("button");

/** Saving is async; reloading before it lands would test nothing. */
async function savedReasoningText(page: Page): Promise<string | undefined> {
  const rows = (await dumpIdbStore(page, THREADS_STORE)) as {
    messages: { parts: { type: string; text?: string }[] }[];
  }[];
  return rows
    .flatMap((row) => row.messages)
    .flatMap((message) => message.parts)
    .find((part) => part.type === "reasoning")?.text;
}

async function openWithGate(page: Page): Promise<RelayGate> {
  const gate = await startRelayGate(page);
  await installRelayRoutes(page, [{ kind: "gated", gate }]);
  await page.goto(WORKSPACE_PATH);
  await openRelay(page);
  return gate;
}

/** Streams reasoning, then holds before the answer so the live state is observable. */
async function streamReasoning(page: Page, gate: RelayGate) {
  await sendMessage(page, "Where are the auth requests?");
  await gate.push([
    { type: "reasoning-start", id: REASONING_ID },
    { type: "reasoning-delta", id: REASONING_ID, delta: REASONING_FIRST },
  ]);
}

/** Ends the reasoning, streams the answer and finishes the turn. */
async function answer(gate: RelayGate) {
  await gate.push([
    { type: "reasoning-delta", id: REASONING_ID, delta: ` ${REASONING_SECOND}` },
    { type: "reasoning-end", id: REASONING_ID },
    { type: "text-start", id: TEXT_ID },
    { type: "text-delta", id: TEXT_ID, delta: ANSWER },
    { type: "text-end", id: TEXT_ID },
  ]);
  await gate.end();
}

test.describe("Relay thinking", () => {
  test("reasoning streams open, then collapses to Thought for Ns when the answer starts", {
    tag: ["@qa", "@critical"],
  }, async ({ seededPage: page, snap }) => {
    const gate = await openWithGate(page);
    await streamReasoning(page, gate);

    await expect(reasoning(page)).toHaveAttribute("data-streaming", "true");
    await expect(reasoningLabel(page)).toHaveText("Thinking");
    await expect(page.getByTestId("relay-reasoning-live")).toBeVisible();
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
    await expect(reasoningBody(page)).toContainText(REASONING_FIRST);
    await snap("01-reasoning-streaming");

    await answer(gate);

    await expect(page.getByTestId("relay-message-assistant").last()).toContainText(
      ANSWER,
    );
    await expect(reasoning(page)).toHaveAttribute("data-streaming", "false");
    await expect(reasoningLabel(page)).toHaveText(THOUGHT_LABEL);
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(reasoningBody(page)).toBeHidden();
    await expect(page.getByTestId("relay-reasoning-live")).toHaveCount(0);
    await snap("02-reasoning-collapsed");
  });

  test("collapsed reasoning reopens on click and folds again", {
    tag: ["@qa", "@high"],
  }, async ({ seededPage: page }) => {
    const gate = await openWithGate(page);
    await streamReasoning(page, gate);
    await answer(gate);
    await expect(reasoningLabel(page)).toHaveText(THOUGHT_LABEL);
    await expect(reasoningBody(page)).toBeHidden();

    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
    await expect(reasoningBody(page)).toContainText(REASONING_FIRST);
    await expect(reasoningBody(page)).toContainText(REASONING_SECOND);

    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(reasoningBody(page)).toBeHidden();
  });

  test("the thread keeps the reasoning, collapsed and reopenable, after a reload", {
    tag: ["@qa", "@high"],
  }, async ({ seededPage: page }) => {
    const gate = await openWithGate(page);
    await streamReasoning(page, gate);
    await answer(gate);
    await expect(reasoningLabel(page)).toHaveText(THOUGHT_LABEL);
    const labelBefore = await reasoningLabel(page).innerText();
    await expect
      .poll(() => savedReasoningText(page))
      .toContain(REASONING_SECOND);

    await page.reload();
    // The dock may restore open or closed; open it only when closed.
    const dockToggle = page.getByTestId("relay-toggle");
    await expect(dockToggle).toBeVisible();
    if ((await dockToggle.getAttribute("aria-expanded")) !== "true") {
      await dockToggle.click();
    }
    await expect(page.getByTestId("relay-dock")).toBeVisible();

    await expect(page.getByTestId("relay-message-assistant").last()).toContainText(
      ANSWER,
    );
    await expect(reasoning(page)).toHaveCount(1);
    await expect(reasoningLabel(page)).toHaveText(labelBefore);
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(reasoningBody(page)).toBeHidden();

    await toggle(page).click();
    await expect(reasoningBody(page)).toContainText(REASONING_FIRST);
    await expect(reasoningBody(page)).toContainText(REASONING_SECOND);
  });
});
