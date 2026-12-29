import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

// Keep in Sight, wherever it is offered, on the recording stand-in for the Mac app's host: no window
// is ever made here. The windows are the shell's own (SightTests and SightControllerTests in Swift).

const kept = (page: Page) =>
  page.evaluate(() =>
    (window.__hostMock?.calls ?? []).filter(([c]) => c === "keepInSight").map(([, ids]) => ids),
  );
const row = (page: Page) => page.getByRole("menuitem", { name: "Keep in Sight" });
const toast = (page: Page, text: string) => page.locator(FRONT_TOAST).filter({ hasText: text });
const chosen = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return [...document.querySelectorAll<HTMLElement>(".sq-grid [aria-selected='true']")].map(
      (card) => String(ctl?.rows.idAt(Number(card.dataset.idx))),
    );
  });

test("a picture's menu and the palette ask for the one that is chosen", async ({ page }) => {
  await openStory(page, "app-collections--item-menu-picture");
  await expect(row(page)).toBeVisible();
  const ids = await chosen(page);
  await row(page).click();
  await expect(page.getByRole("menu")).toBeHidden();
  await expect.poll(() => kept(page)).toEqual(ids);

  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("keep in sight");
  await page.getByRole("option", { name: "Keep in Sight" }).click();
  await expect.poll(() => kept(page)).toEqual([...ids, ...ids]);
});

test("more than five are refused in plain words, and so is one that cannot be shown", async ({
  page,
}) => {
  await openStory(page, "app-temporary-place--card");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  const cards = page.locator(".sq-grid").getByRole("option");
  await cards.first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await cards.first().click({ button: "right" });
  await row(page).click();
  await expect(toast(page, "Only 5 items can be in sight at once")).toBeVisible();

  await page.keyboard.press("Escape");
  await cards.first().click();
  await page.evaluate(() => {
    if (window.__hostMock) window.__hostMock.refuse = "keepInSight";
  });
  await cards.first().click({ button: "right" });
  await row(page).click();
  await expect(toast(page, "Could not keep it in sight")).toBeVisible();
});

test("the large view has a button for it beside Close", async ({ page }) => {
  await openStory(page, "app-temporary-place--card");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await page.locator(".sq-grid").getByRole("option").first().dblclick();
  const button = page.getByRole("button", { name: "Keep in Sight" });
  await expect(button).toBeVisible();
  const ids = await chosen(page);
  await button.click();
  await expect.poll(() => kept(page)).toEqual(ids.slice(0, 1));
  // The picture stays open.
  await expect(button).toBeVisible();
});

test("the zoom keeps clear of the corner, which its button makes wider", async ({ page }) => {
  await openStory(page, "app-temporary-place--card");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await page.locator(".sq-grid").getByRole("option").first().dblclick();
  await expect(page.getByRole("button", { name: "Keep in Sight" })).toBeVisible();
  const box = async (of: string) => {
    const b = await page.locator(of).boundingBox();
    if (!b) throw new Error(`no ${of}`);
    return { left: b.x, right: b.x + b.width };
  };
  // Pressed once, the Inspector stays as it was chosen and no longer goes by the width.
  const button = page.getByRole("button", { name: /^(Show|Hide) Inspector$/ });
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await button.click();
  let shown = false;
  await expect(button).toHaveAttribute("aria-expanded", "false");
  for (const width of [720, 900, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    for (let i = 0; i < 2; i++) {
      await button.click();
      shown = !shown;
      await expect(button).toHaveAttribute("aria-expanded", String(shown));
      await expect(async () => {
        const [zoom, corner] = [await box(".sq-focus-zoom"), await box(".sq-focus-corner")];
        expect(corner.left - zoom.right, `at ${width} px`).toBeGreaterThanOrEqual(8);
      }).toPass({ timeout: 3000 });
    }
  }
});

test("a picture on a board", async ({ page }) => {
  await page.addInitScript(() => {
    window.__useFakeHost = true;
  });
  await openStory(page, "app-boards--present");
  const board = page.locator(".sq-board-page:not([data-leaving])");
  await expect(page.locator(".sq-board-host > .sq-board")).toBeFocused();
  await board.locator("[data-node-id]:has(img)").first().click({ button: "right" });
  await row(page).click();
  await expect.poll(async () => (await kept(page)).length).toBe(1);
  expect((await kept(page))[0]).toMatch(/^itm_/);
});

test("a browser does not offer it", async ({ page }) => {
  await openStory(page, "app-boards--present");
  await expect(page.locator(".sq-board-host > .sq-board")).toBeFocused();
  await page.locator(".sq-board-page [data-node-id]:has(img)").first().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Open", exact: true })).toBeVisible();
  await expect(row(page)).toHaveCount(0);
});

test("from the panel over another app: Option Return, and the panel goes", async ({ page }) => {
  const asked = () => page.evaluate(() => window.__anyApp?.asked ?? []);
  await openStory(page, "app-from-any-app--opened");
  await expect(page.getByRole("button", { name: /Keep in Sight/ })).toBeVisible();
  const first = (await page.locator(".sq-any-tile").first().getAttribute("id"))?.slice(7);
  await page.keyboard.press("Alt+Enter");
  await expect
    .poll(async () => (await asked()).slice(-2))
    .toEqual([["keepInSight", [first]], ["close"]]);

  await openStory(page, "app-from-any-app--opened");
  await page.evaluate(() => {
    if (window.__anyApp) window.__anyApp.refuse = true;
  });
  await page.getByRole("button", { name: /Keep in Sight/ }).click();
  await expect(page.locator(".sq-any-what")).toHaveText(
    "Only 5 items can be in sight at once, and 5 are already",
  );
  expect((await asked()).map(([what]) => what)).not.toContain("close");
});
