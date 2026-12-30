import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// What a person sees as the grid shows something else: the cards that stay go on from where they are
// to where they belong, and nothing they hold is lost on the way. Looked at in the very task in which
// the page changes, never by a frame that a busy machine may leave out.

interface Step {
  /** The query's rows are others than before this commit. */
  turned: boolean;
  /** How far the card furthest from where it was a moment before is, of those that stay. */
  jump: number;
  /** So many cards of the rows are on screen, and so many that are gone. */
  cards: number;
  leaving: number;
  moving: boolean;
}
declare global {
  interface Window {
    __steps?: Step[];
  }
}

const field = (page: Page) => page.locator(".sq-shell-search .sq-search-input");
const ids = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return ctl ? Array.from({ length: ctl.rows.count }, (_, i) => String(ctl.rows.idAt(i))) : [];
  });
const card = (page: Page, id: string) =>
  page.evaluate((id) => {
    const grid = window.__squurlShell?.grid;
    const ctl = grid?.controller;
    const idx = ctl?.rows.indexOf(id as never) ?? -1;
    const el = ctl?.elementAt(idx);
    const r = el?.getBoundingClientRect();
    return {
      idx,
      chosen: el?.getAttribute("aria-selected") === "true",
      focused: document.activeElement === el,
      at: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width)] : null,
      top: ctl?.scrollTop ?? -1,
    };
  }, id);
/** Notes each change of the page from here on: where the cards stood, and where they are drawn then. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    if (!ctl) throw new Error("no grid");
    const steps: Step[] = [];
    window.__steps = steps;
    const look = () => {
      const at = new Map<string, DOMRect>();
      for (const i of ctl.visible) {
        const r = ctl.elementAt(i)?.getBoundingClientRect();
        if (r && r.bottom > ctl.box.top && r.top < ctl.box.top + ctl.viewportH)
          at.set(String(ctl.rows.idAt(i)), r);
      }
      return at;
    };
    const commit = ctl.sync;
    let of = ctl.rowsOf;
    /** Every way stands still, so far on: a busy machine changes nothing of what is read. */
    const hold = (ms: number) => {
      for (const way of document.getAnimations()) {
        way.pause();
        way.currentTime = ms;
      }
    };
    // As the last change left them: a card that is sent elsewhere has let go of its way already as the
    // next begins.
    let was = look();
    const noted: typeof commit = (fn) => {
      commit(fn);
      const turned = ctl.rowsOf !== of;
      of = ctl.rowsOf;
      if (turned) hold(0);
      const is = look();
      const jumps = [...is].map(([id, r]) => {
        const from = was.get(id);
        return from ? Math.hypot(r.x - from.x, r.y - from.y) : 0;
      });
      steps.push({
        turned,
        jump: Math.max(0, ...jumps),
        cards: is.size,
        leaving: ctl.leaving.size,
        moving: ctl.animating,
      });
      // The next change finds them in the middle of their ways.
      if (turned) hold(120);
      was = look();
    };
    // The page gives it its own at each render.
    Object.defineProperty(ctl, "sync", { get: () => noted, set: () => {} });
  });
const steps = (page: Page) => page.evaluate(() => window.__steps ?? []);
const still = (page: Page) =>
  page.waitForFunction(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return ctl && !ctl.animating && ctl.leaving.size === 0 && !ctl.loading;
  });

test("a search, a change of mind in the middle of it, and the card one has chosen is where it was", async ({
  page,
}) => {
  await openStory(page, "app-by-color--newest");
  await still(page);
  // A note that has the word, and is chosen.
  const note = (await ids(page)).at(1) ?? "";
  await page.locator(".sq-shell-grid [data-idx='1']").click({ position: { x: 20, y: 8 } });
  // A card under the pointer stands 2 px higher.
  await page.mouse.move(2, 2);
  await expect(page.locator(".sq-shell-grid [data-idx='1']")).toHaveCSS("translate", "none");
  const before = await card(page, note);
  expect(before).toMatchObject({ chosen: true });
  await watch(page);

  await field(page).fill("bronze");
  await expect.poll(async () => (await ids(page))[0]).toBe(note);
  // It is still on its way to the first place as the words go again.
  await field(page).fill("");
  await expect.poll(async () => (await ids(page))[1]).toBe(note);
  const seen = await steps(page);
  const turns = seen.filter((s) => s.turned);
  expect(turns.map((s) => s.moving)).toEqual([true, true]);
  // The page is never without a card, what is gone is seen going, and nothing jumps.
  expect(Math.min(...seen.map((s) => s.cards + s.leaving))).toBeGreaterThan(0);
  expect(turns[0]?.leaving).toBeGreaterThan(5);
  expect(Math.max(...seen.map((s) => s.jump))).toBeLessThan(1);

  await page.evaluate(() => {
    for (const way of document.getAnimations()) way.play();
  });
  await still(page);
  const after = await card(page, note);
  expect(after.at).toEqual(before.at);
  expect(after).toMatchObject({ chosen: true, idx: 1 });
});

test("More Like This from an open picture: it is the first card, and stands where it was once the chip goes", async ({
  page,
}) => {
  await openStory(page, "app-by-color--newest");
  await still(page);
  // One that the page has to be scrolled for.
  await page.evaluate(() => window.__squurlShell?.grid?.controller.scrollBy(700));
  await expect
    .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller.fast))
    .toBe(false);
  const asked = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const at = ctl?.visible.find((i) => {
      const r = ctl.viewportRect(i);
      return r && r.y > 200 && r.y + r.h < 700 && ctl.record(i)?.analysis === "done";
    });
    return at === undefined || !ctl ? "" : String(ctl.rows.idAt(at));
  });
  expect(asked).not.toBe("");
  const { idx } = await card(page, asked);
  await page.locator(`.sq-shell-grid [data-idx="${idx}"]`).dblclick();
  await page.locator(".sq-shell-similar .sq-inspector-near").first().waitFor();
  const before = await page.evaluate(() => window.__squurlShell?.grid?.controller.scrollTop);

  await page.getByRole("button", { name: "More Like This" }).first().click();
  await expect.poll(async () => (await ids(page))[0]).toBe(asked);
  // The open picture comes down on its own card, which shows once it is there.
  await expect(page.locator(".sq-morph")).toBeHidden();
  await still(page);
  expect(await card(page, asked)).toMatchObject({ idx: 0, top: 0 });
  await expect(page.locator(".sq-shell-grid [data-idx='0']")).toBeVisible();

  await page.getByRole("button", { name: /^Like .*\. Remove$/ }).click();
  await expect.poll(async () => (await card(page, asked)).idx).toBe(idx);
  await still(page);
  expect((await card(page, asked)).top).toBe(before);
});
