import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures/qa";
import {
  expandWorkedGroups,
  openRelay,
  sendMessage,
} from "../../fixtures/relayE2eHelpers";
import {
  installProxyRoutes,
  installRelayRoutes,
  type RelayScript,
} from "../../fixtures/relayRoutes";
import { dumpIdbStore } from "../../fixtures/relayV2Helpers";

const WORKSPACE_PATH = "/app";
const SAMPLE_ID = "qa-e2e-relay-req";
const SAMPLE_NAME = "QA E2E Relay - Sample request";
const ACTIVE_ENV_KEY = "requestly_active_env_id";
const RELAY_ENV_ID = "qa-e2e-relay-env";
const WRONG_ID = "7f3c9e2a-1b4d-4c8e-9a6f-0d5b2e8c1a37";
const SETTING_ID = "showHealthMonitor";
const SETTING_LABEL = "Health indicators";
const SETTINGS_STORE = "settings";

const confirmCard = (page: Page) => page.getByTestId("relay-confirm-card");
const approve = (page: Page) => page.getByTestId("relay-confirm-approve");
const assistantBubbles = (page: Page) =>
  page.getByTestId("relay-message-assistant");

type ToolCall = { toolName: string; input: unknown };
const calls = (...items: ToolCall[]) =>
  ({ kind: "clientTools", calls: items }) satisfies RelayScript;
const reply = (text: string) => ({ kind: "text", text }) satisfies RelayScript;

async function open(page: Page, scripts: RelayScript[]) {
  await page.addInitScript(
    ([key, id]) => localStorage.setItem(key, id),
    [ACTIVE_ENV_KEY, RELAY_ENV_ID],
  );
  const routes = await installRelayRoutes(page, scripts);
  const proxy = await installProxyRoutes(page, () => ({
    status: 200,
    statusText: "OK",
    body: JSON.stringify({ ok: true }),
  }));
  await page.goto(WORKSPACE_PATH);
  await openRelay(page);
  return { routes, proxy };
}

/** The persisted app settings row; stays null until a setting has been saved. */
async function savedSettings(page: Page) {
  const rows = (await dumpIdbStore(page, SETTINGS_STORE)) as {
    showHealthMonitor?: boolean;
  }[];
  return rows.find((row) => "showHealthMonitor" in row) ?? null;
}

test.describe("Relay agent reliability: live chain", () => {
  test("wrong id then recovery without a prose question",
    { tag: ["@qa", "@critical"] },
    async ({ seededPage: page, snap }) => {
      const done = `Read ${SAMPLE_NAME} after fixing the id`;
      const { routes } = await open(page, [
        calls({ toolName: "get_request", input: { requestId: WRONG_ID } }),
        calls({ toolName: "get_request", input: { requestId: SAMPLE_ID } }),
        reply(done),
      ]);

      await sendMessage(page, "Show me the sample request");

      await expect(assistantBubbles(page).last()).toContainText(done);
      await expect(page.getByTestId("relay-ask-card")).toHaveCount(0);
      await expect.poll(() => routes.requestBodies.length).toBe(3);

      await expandWorkedGroups(page);
      await expect(
        page.getByTestId("relay-tool-row").filter({ hasText: "Couldn't find that request" }),
      ).toHaveCount(1);
      // The raw id is for the model, never for the user.
      await expect(page.getByTestId("relay-dock")).not.toContainText(WRONG_ID);
      await snap("01-wrong-id-recovered");
    },
  );

  test("imperative run request ends with run results after the approval card",
    { tag: ["@qa", "@critical"] },
    async ({ seededPage: page, snap }) => {
      const done = "The request returned status 200.";
      const { routes, proxy } = await open(page, [
        calls({ toolName: "send_request", input: { requestId: SAMPLE_ID } }),
        reply(done),
      ]);

      await sendMessage(page, "Run the sample request");

      await expect(confirmCard(page)).toBeVisible();
      expect(proxy.requestedUrls).toHaveLength(0);
      await snap("02-approval-card");
      await approve(page).click();

      await expect.poll(() => proxy.requestedUrls.length).toBe(1);
      await expect(assistantBubbles(page).last()).toContainText(done);
      await expect(confirmCard(page)).toHaveCount(0);
      await expect(page.getByTestId("relay-ask-card")).toHaveCount(0);
      await expect.poll(() => routes.requestBodies.length).toBe(2);
      expect(JSON.stringify(routes.requestBodies[1])).toContain('"status":200');
    },
  );

  test("settings change via set_setting and undo",
    { tag: ["@qa", "@high"] },
    async ({ seededPage: page, snap }) => {
      await open(page, [
        calls({ toolName: "set_setting", input: { id: SETTING_ID, value: false } }),
        reply("Turned the health indicators off."),
      ]);

      await sendMessage(page, "Turn off the health indicators");

      const changeCard = page
        .getByTestId("relay-change-card")
        .filter({ hasText: `Changed ${SETTING_LABEL}` });
      await expandWorkedGroups(page);
      await expect(changeCard).toHaveCount(1);
      await expect.poll(async () => (await savedSettings(page))?.showHealthMonitor).toBe(false);
      await snap("03-setting-changed");

      await changeCard.getByRole("button", { name: "Undo" }).click();

      await expect(changeCard.getByTestId("relay-change-undone")).toBeVisible();
      await expect.poll(async () => (await savedSettings(page))?.showHealthMonitor).toBe(true);
    },
  );
});
