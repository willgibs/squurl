import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Two to four pictures looked at together (packages/app/src/compare).

const card = (page: Page, i: number) => page.locator(`.sq-grid-card[data-idx='${i}']`);
const compared = (page: Page, count: number) =>
  page.getByRole("dialog", { name: `Compare ${count} pictures` });
const stage = (page: Page) => page.locator(".sq-focus-stage");
const edge = (page: Page) => page.getByRole("slider", { name: "Edge" });

/** Where all of each picture is drawn, once none is on its way. */
async function drawn(page: Page): Promise<DOMRect[]> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => !(a.effect as KeyframeEffect).target?.closest(".sq-compare, .sq-morph")),
  );
  return page
    .locator(".sq-compare-picture")
    .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()));
}
const middle = (r: DOMRect) => [r.x + r.width / 2, r.y + r.height / 2] as const;

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, "app-compare--prints");
});

test("chosen pictures stand side by side, zoom as one, lie over each other, and go back to their cards", async ({
  page,
}) => {
  const button = page.getByRole("button", { name: "Compare", exact: true });
  await card(page, 0).click();
  await expect(page.getByRole("toolbar", { name: "Selection" })).toBeVisible();
  await expect(button).toHaveCount(0);
  await card(page, 2).click({ modifiers: ["ControlOrMeta"] });
  await card(page, 4).click({ modifiers: ["ControlOrMeta"] });
  await button.click();
  await expect(compared(page, 3)).toBeFocused();
  const fit = await drawn(page);
  await expect(card(page, 2)).toBeHidden();

  // Zoomed over one of them, all grow by as much, about the same part of each.
  await page.mouse.move(...middle(fit[1] as DOMRect));
  await page.keyboard.press("ControlOrMeta+1");
  const near = await drawn(page);
  const by = near.map((r, i) => r.width / (fit[i]?.width ?? 1));
  expect(by[0]).toBeGreaterThan(1.5);
  for (const one of by) expect(one).toBeCloseTo(by[0] as number, 2);
  const under = near.map((r, i) => (middle(fit[i] as DOMRect)[0] - r.x) / r.width);
  for (const one of under) expect(one).toBeCloseTo(0.5, 2);
  await page.keyboard.press("Escape");
  expect(await drawn(page)).toEqual(fit);

  // The one under the pointer is taken away, and the others close the gap.
  await page.mouse.move(...middle(fit[2] as DOMRect));
  await page.keyboard.press("Backspace");
  await expect(compared(page, 2)).toBeVisible();
  await expect(page.locator(".sq-compare-picture")).toHaveCount(2);
  const two = await drawn(page);
  expect(two[0]?.width).toBeGreaterThan(fit[0]?.width ?? 0);

  // Over each other, the edge goes with the pointer until a press holds it.
  await page.getByRole("button", { name: "Overlay" }).click();
  const [a, b] = await drawn(page);
  expect(a?.width).toBe(b?.width);
  expect(a?.x).toBe(b?.x);
  await expect(edge(page)).toHaveAttribute("aria-valuenow", "50");
  await page.mouse.move((a?.x ?? 0) + (a?.width ?? 0) / 4, 400, { steps: 3 });
  await expect(edge(page)).toHaveAttribute("aria-valuenow", "25");
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move((a?.x ?? 0) + (a?.width ?? 0) / 2, 400, { steps: 3 });
  await expect(edge(page)).toHaveAttribute("aria-valuenow", "25");
  await page.keyboard.press("o");
  expect(await drawn(page)).toEqual(two);

  // One alone, stepped to the other, and back among them.
  await page.mouse.click(...middle(two[0] as DOMRect));
  await expect(stage(page)).toBeVisible();
  await expect(page.locator(".sq-focus-count")).toHaveText("1 of 2");
  await page.keyboard.press("j");
  await expect(page.locator(".sq-focus-count")).toHaveText("2 of 2");
  await page.keyboard.press("Escape");
  await expect(stage(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Open The Sea off Satta/ })).toBeFocused();
  expect(await drawn(page)).toEqual(two);

  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-compare")).toHaveCount(0);
  for (const i of [0, 2, 4]) {
    await expect(card(page, i)).toBeVisible();
    await expect(card(page, i)).toHaveAttribute("aria-selected", "true");
  }
  await expect(page.locator(".sq-grid-card:focus")).toHaveCount(1);
});

test("Option on one that is like the open picture compares the two; with one taken away it is open again", async ({
  page,
}) => {
  await card(page, 2).dblclick();
  await expect(stage(page)).toBeVisible();
  await page.keyboard.down("Alt");
  await expect(page.getByRole("region", { name: "Compare With" })).toBeVisible();
  await page.locator(".sq-inspector-near").first().click();
  await page.keyboard.up("Alt");
  await expect(compared(page, 2)).toBeFocused();
  await expect(stage(page)).toHaveCount(0);
  const [, other] = await drawn(page);
  await page.mouse.move(...middle(other as DOMRect));
  await page.keyboard.press("Backspace");
  await expect(stage(page)).toBeVisible();
  await expect(page.locator(".sq-compare")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(stage(page)).toHaveCount(0);
  await expect(card(page, 2)).toBeVisible();
});
