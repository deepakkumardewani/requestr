import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures/qa";

// Regression for F5: sidebar collections stayed open after the chevron was
// clicked (AccordionContent never unmounted its panel). Uses seeded data from
// e2e/fixtures/seed/ (read-only here: tests only expand and collapse).
const SYNTHETIC = { id: "qa-p2sb-synthetic", requests: 500 };
const OPENAI = { id: "qa-p2sb-openai", requests: 148 };
const NESTED = {
  collectionId: "qa-v2nav-col",
  outerId: "qa-v2nav-folder-outer",
  innerId: "qa-v2nav-folder-inner",
  requestName: "TOOLNAV Deep request",
};
// The close transition is 200ms; allow headroom but stay tight enough to catch
// a panel that never unmounts.
const COLLAPSE_BUDGET_MS = 1_000;
const SCREENSHOT_DIR = "test-results/qa/sidebar-collapse";

function collectionItem(page: Page, id: string): Locator {
  return page.getByTestId(`collection-item-${id}`);
}

function trigger(page: Page, id: string): Locator {
  return collectionItem(page, id).getByRole("button").first();
}

function panel(page: Page, id: string): Locator {
  return collectionItem(page, id).locator('[data-slot="accordion-content"]');
}

async function openSidebar(page: Page, id: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app");
  await expect(trigger(page, id)).toBeVisible();
  await expect(trigger(page, id)).toHaveAttribute("aria-expanded", "false");
}

async function expand(page: Page, id: string) {
  await trigger(page, id).click();
  await expect(trigger(page, id)).toHaveAttribute("aria-expanded", "true");
  await expect(
    collectionItem(page, id).getByTestId("request-item").first(),
  ).toBeVisible();
}

async function collapse(page: Page, id: string) {
  await trigger(page, id).click();
  await expect(trigger(page, id)).toHaveAttribute("aria-expanded", "false", {
    timeout: COLLAPSE_BUDGET_MS,
  });
  await expect(collectionItem(page, id).getByTestId("request-item")).toHaveCount(
    0,
    { timeout: COLLAPSE_BUDGET_MS },
  );
  await expect(panel(page, id)).toBeHidden({ timeout: COLLAPSE_BUDGET_MS });
}

test.describe("Sidebar collapse @qa", () => {
  test("collapse large collection @critical", async ({
    seededPage: page,
  }) => {
    await openSidebar(page, SYNTHETIC.id);
    await expect(
      page.getByTestId(`collection-count-${SYNTHETIC.id}`),
    ).toHaveText(String(SYNTHETIC.requests));

    await expand(page, SYNTHETIC.id);
    await expect(panel(page, SYNTHETIC.id)).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/01-large-expanded.png` });

    await collapse(page, SYNTHETIC.id);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/02-large-collapsed.png` });
  });

  test("expand and collapse twice @high", async ({ seededPage: page }) => {
    await openSidebar(page, OPENAI.id);

    for (let cycle = 0; cycle < 2; cycle++) {
      await expand(page, OPENAI.id);
      await collapse(page, OPENAI.id);
    }

    // A second collection stays independent of the first.
    await expand(page, SYNTHETIC.id);
    await expect(trigger(page, OPENAI.id)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await collapse(page, SYNTHETIC.id);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/03-twice-collapsed.png` });
  });

  test("nested folder collapses @high", async ({ seededPage: page }) => {
    await openSidebar(page, NESTED.collectionId);
    const outer = page.getByTestId(`folder-item-${NESTED.outerId}`);
    const inner = page.getByTestId(`folder-item-${NESTED.innerId}`);
    const request = page
      .getByTestId("request-item")
      .filter({ hasText: NESTED.requestName });

    await trigger(page, NESTED.collectionId).click();
    // Folders default to expanded, so the deep request is visible right away.
    await expect(outer).toBeVisible();
    await expect(inner).toBeVisible();
    await expect(request).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/04-nested-expanded.png` });

    await inner.click();
    await expect(request).toHaveCount(0, { timeout: COLLAPSE_BUDGET_MS });
    await expect(inner).toBeVisible();

    await outer.click();
    await expect(inner).toHaveCount(0, { timeout: COLLAPSE_BUDGET_MS });

    // The collection itself still collapses after its folders were toggled.
    await collapse(page, NESTED.collectionId);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/05-nested-collapsed.png` });
  });
});
