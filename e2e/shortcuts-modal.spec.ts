import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/qa";

const OPEN_SHORTCUTS = "Control+/";

/** Re-press until the listener (attached after hydration) opens the modal. */
async function openShortcutsModal(page: Page) {
  await expect(async () => {
    await page.keyboard.press(OPEN_SHORTCUTS);
    await expect(page.getByRole("combobox")).toBeVisible({ timeout: 1000 });
  }).toPass();
}

test.describe("Shortcuts modal keyboard flow @qa", () => {
  test("open modal, filter, ArrowDown, Enter runs action @high", async ({
    seededPage: page,
    snap,
  }) => {
    await page.goto("/app");
    await openShortcutsModal(page);

    const search = page.getByRole("combobox");
    await expect(search).toBeFocused();

    await search.fill("imp");
    const options = page.getByRole("option");
    // "imp" matches Import Collection (and possibly others); ArrowDown must
    // move the active option, so assert on the active descendant by name.
    await expect(options.first()).toBeVisible();
    const importOption = page.getByRole("option", {
      name: /Import Collection/,
    });
    await expect(importOption).toBeVisible();
    await snap("01-filtered");

    // Move down until Import Collection is active (works whatever the order).
    const count = await options.count();
    for (let i = 0; i < count; i++) {
      if ((await importOption.getAttribute("aria-selected")) === "true") break;
      await search.press("ArrowDown");
    }
    await expect(importOption).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("shortcut-run-hint")).toHaveText("↵Run");

    await search.press("Enter");
    await expect(page.getByRole("combobox")).toBeHidden();
    await expect(
      page.getByRole("dialog").filter({ hasText: /import/i }),
    ).toBeVisible();
    await snap("02-import-open");
  });

  test("context-bound row has no hint @normal", async ({
    seededPage: page,
    snap,
  }) => {
    await page.goto("/app");
    await openShortcutsModal(page);

    const search = page.getByRole("combobox");
    await search.fill("Run chain");
    const runChain = page.getByRole("option", { name: /Run chain/ });
    await expect(runChain).toHaveAttribute("aria-selected", "true");
    await expect(runChain).toBeVisible();
    await expect(page.getByTestId("shortcut-run-hint")).toHaveCount(0);

    // Enter on a reference-only row must not close the modal.
    await search.press("Enter");
    await expect(search).toBeVisible();
    await snap("01-no-hint");
  });
});
