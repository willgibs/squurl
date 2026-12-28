import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// What an agent hears when it asks what is selected or open (`view.get`), from the window's side
// (packages/app/src/shell/viewTeller.ts): the same as is on the screen, and said seldom.

const LIVE = "app-agents-at-work--live";
const LARGE = "app-bench--library";
const card = (page: Page, i: number) =>
  page.locator(`.sq-shell-grid .sq-grid-card[data-idx='${i}']`);

interface Told {
  window: boolean;
  itemId?: string;
  board?: { name: string };
  collection?: { name: string };
  total: number;
  itemIds: string[];
  nodes?: { type: string }[];
}

const asked = (page: Page): Promise<Told> =>
  page.evaluate(async () => {
    const agent = window.__benchMock?.agent ?? window.__agentsMock?.app("Claude Desktop");
    return JSON.parse(JSON.stringify(await agent?.call("view.get", { limit: 500 })));
  });
/** The library's items in the order the grid shows them. */
const newest = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const agent = window.__agentsMock?.app("Claude Desktop");
    return (await agent?.call("items.query", { sort: "newest" }))?.rows.map((r) => r[0]) ?? [];
  });

test("an agent hears what is selected, in the order it is seen, and what is open", async ({
  page,
}) => {
  await openStory(page, LIVE);
  await expect.poll(async () => (await asked(page)).window).toBe(true);
  expect(await asked(page)).toMatchObject({ total: 0, itemIds: [] });

  const order = await newest(page);
  await card(page, 4).click();
  await card(page, 0).click({ modifiers: ["ControlOrMeta"] });
  await card(page, 2).click({ modifiers: ["ControlOrMeta"] });
  const three = [order[0], order[2], order[4]];
  await expect.poll(async () => (await asked(page)).itemIds).toEqual(three);

  // A picture opened large is said beside what is selected, and is gone once it is closed.
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-focus-stage, .sq-focus-page").first()).toBeVisible();
  await expect.poll(async () => (await asked(page)).itemId).toBeTruthy();
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await asked(page)).itemId).toBeUndefined();

  await page.keyboard.press("ControlOrMeta+a");
  await expect.poll(async () => (await asked(page)).total).toBe(order.length);
  await card(page, 1).click({ modifiers: ["ControlOrMeta"] });
  await expect
    .poll(async () => (await asked(page)).itemIds)
    .toEqual(order.filter((_, i) => i !== 1));
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await asked(page)).total).toBe(0);
});

test("on a board an agent hears of the board and what is selected there, not of the grid under it", async ({
  page,
}) => {
  await openStory(page, LIVE);
  const order = await newest(page);
  for (const i of [0, 1, 2]) await card(page, i).click({ modifiers: ["ControlOrMeta"] });
  await page.getByRole("button", { name: "Add to Board" }).click();
  await page.getByRole("menuitem", { name: "New Board" }).click();
  await page.keyboard.type("Header ideas");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await asked(page)).board?.name).toBe("Header ideas");
  await page.keyboard.press("ControlOrMeta+a");
  await expect.poll(async () => (await asked(page)).nodes?.length).toBe(3);
  expect(new Set((await asked(page)).itemIds)).toEqual(new Set(order.slice(0, 3)));
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await asked(page)).total).toBe(0);
  expect((await asked(page)).board?.name).toBe("Header ideas");
});

test("with 10,000 items a long drag is told once at its end, and all of them in a few words", async ({
  page,
}) => {
  await openStory(page, LARGE);
  const told = () => page.evaluate(() => [...(window.__benchMock?.told ?? [])]);
  await expect.poll(told).toHaveLength(1);
  const grid = await page.locator(".sq-shell-grid").boundingBox();
  if (!grid) throw new Error("no grid");
  const first = await card(page, 0).boundingBox();
  if (!first) throw new Error("no card");
  // From the gap beside the first card, down to the bottom edge, where the page scrolls on under it.
  await page.mouse.move(first.x - 6, first.y + 4);
  await page.mouse.down();
  await page.mouse.move(grid.x + grid.width - 60, grid.y + grid.height - 3, { steps: 20 });
  const chosen = () => page.locator(".sq-shell-grid .sq-grid-card[aria-selected='true']").count();
  await expect.poll(chosen).toBeGreaterThan(5);
  await page.waitForTimeout(1500);
  expect(await told()).toHaveLength(1);
  await page.mouse.up();
  await expect.poll(told).toHaveLength(2);
  const some = (await asked(page)).total;
  expect(some).toBeGreaterThan(20);

  await page.keyboard.press("ControlOrMeta+a");
  const there = await page.evaluate(
    async () => (await window.__benchMock?.agent.call("items.query", { limit: 1 }))?.total,
  );
  expect(there).toBeGreaterThan(9000);
  await expect.poll(async () => (await asked(page)).total).toBe(there);
  const sizes = await told();
  expect(sizes).toHaveLength(3);
  expect(sizes[2]).toBeLessThan(200);
  test.info().annotations.push({ type: "told", description: `${some} items: ${sizes.join(", ")}` });
});
