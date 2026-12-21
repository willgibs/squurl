import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Lane GS1: the grid keeps its place. A card size change leaves a grid at its top at its top, and
// otherwise keeps the card first in view where it was; new saves show at the top of a grid at its
// top and wait above a grid scrolled down. On the mock core; the pictures walk checks the same on
// the real one (ShellPicturesPage: the seeding and the card size states).

// Every step waits on a condition; these limits only bound a hang on a loaded machine.
test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
// Wide enough that each size gives the grid its own number of columns.
test.use({ viewport: { width: 1280, height: 800 } });

const STORY = "app-shell--playground";

test.beforeEach(async ({ page }) => {
  await openStory(page, STORY);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await page.waitForFunction(() => (window.__squurlShell?.grid?.controller.total ?? 0) > 0);
});

/** The grid's scroll, and the card first in view (the lowest index on screen) with its y. */
const place = (page: Page) =>
  page.evaluate(() => {
    const c = window.__squurlShell?.grid?.controller;
    if (!c) throw new Error("no grid");
    let first = -1;
    for (const i of c.visible) {
      const r = c.viewportRect(i);
      if (!r || r.y + r.h <= c.box.top || r.y >= c.box.top + c.viewportH) continue;
      if (first < 0 || i < first) first = i;
    }
    return {
      top: c.scrollTop,
      dom: c.scroller?.scrollTop ?? -1,
      id: first >= 0 ? String(c.rows.idAt(first)) : "",
      y: first >= 0 ? (c.viewportRect(first)?.y ?? 0) : 0,
      columns: c.layout.cols,
      focus: c.focusIdx,
      total: c.total,
    };
  });

/** Where the card with this id is on screen now. */
const yOf = (page: Page, id: string) =>
  page.evaluate((at) => {
    const c = window.__squurlShell?.grid?.controller;
    const i = c ? c.rows.rows.findIndex((row) => String(row[0]) === at) : -1;
    return c && i >= 0 ? (c.viewportRect(i)?.y ?? null) : null;
  }, id);

/** Waits until no card is in flight and the scroller is where the grid put it. */
const still = (page: Page) =>
  page.waitForFunction(() => {
    const c = window.__squurlShell?.grid?.controller;
    return !!c && !c.animating && c.scroller?.scrollTop === c.scrollTop;
  });

async function scrollGrid(page: Page, top: number): Promise<void> {
  await page.evaluate((t) => {
    const s = window.__squurlShell?.grid?.controller.scroller;
    if (s) s.scrollTop = t;
  }, top);
  await page.waitForFunction((t) => window.__squurlShell?.grid?.controller.scrollTop === t, top);
}

async function choose(page: Page, size: string): Promise<void> {
  const before = (await place(page)).columns;
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitemradio", { name: size }).click();
  await expect(page.getByRole("menu")).toBeHidden();
  await expect.poll(async () => (await place(page)).columns).not.toBe(before);
  await still(page);
}

test("a card size change keeps a grid at its top there, and else the first card in view", async ({
  page,
}) => {
  // A card left focused below the first row once pulled a grid at its top down to wherever that
  // card went (the pictures walk, 720 Dark: 327 px).
  const card = await page.evaluate(() => {
    const c = window.__squurlShell?.grid?.controller;
    if (!c) throw new Error("no grid");
    const first = c.viewportRect(0);
    for (const i of c.visible) {
      const r = c.viewportRect(i);
      if (!r || !first || r.y <= first.y + 10 || r.y + r.h > c.box.top + c.viewportH) continue;
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    }
    throw new Error("no card below the first row");
  });
  await page.mouse.click(card.x, card.y);
  await page.keyboard.press("Escape"); // the selection goes; the focus stays
  await expect.poll(async () => (await place(page)).focus).toBeGreaterThan(0);
  await still(page);

  await choose(page, "Large");
  expect(await place(page)).toMatchObject({ top: 0, dom: 0 });
  await choose(page, "Medium");
  expect(await place(page)).toMatchObject({ top: 0, dom: 0 });

  // Scrolled down: the card first in view stays first in view, where it was.
  await scrollGrid(page, 500);
  for (const size of ["Large", "Medium"]) {
    const before = await place(page);
    await choose(page, size);
    const y = await yOf(page, before.id);
    expect(y).not.toBeNull();
    expect(Math.abs((y as number) - before.y)).toBeLessThanOrEqual(2);
    expect((await place(page)).top).toBeGreaterThan(0);
  }
});

test("new saves show at the top of a grid at its top, and wait above a grid scrolled down", async ({
  page,
}) => {
  // Several at once, as a batch from the extension or an agent arrives: enough to push the old
  // first card below the first row, which once moved a grid at its top down by as much.
  const add = async (word: string) => {
    const { total } = await place(page);
    const ids = await page.evaluate(async (w) => {
      const r = await window.__shellMock?.agent.call("items.add", {
        inputs: Array.from({ length: 8 }, (_, i) => ({ kind: "note" as const, text: `${w} ${i}` })),
      });
      return (r?.outcomes ?? []).map((o) => ("id" in o ? String(o.id) : ""));
    }, word);
    expect(ids).toHaveLength(8);
    await expect.poll(async () => (await place(page)).total).toBe(total + 8);
    await still(page);
    return ids;
  };

  const shown = await add("arrives at the top");
  const top = await place(page);
  expect(top).toMatchObject({ top: 0, dom: 0 });
  expect(shown).toContain(top.id);

  await scrollGrid(page, 500);
  const before = await place(page);
  await add("arrives while scrolled down");
  const after = await place(page);
  expect(await yOf(page, before.id)).not.toBeNull();
  expect(Math.abs(((await yOf(page, before.id)) as number) - before.y)).toBeLessThanOrEqual(2);
  expect(after.top).toBeGreaterThan(500);
});
