import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The name at the head of a page stands on three lines at most, with the way up before it: the ring
// of the way up is whole wherever it ends, and nothing of a fourth line shows, also in scripts whose
// marks reach out of their line.

/** Each longer than a name can be. */
const TALL = {
  Vietnamese: "Ế Ẫ Ǻ Ỗ Ấy ".repeat(40),
  Thai: "ปี่ปู่ญี่ปุ่นที่นี่ ".repeat(40),
  Tibetan: "སྒྲུབ་བརྒྱུད་ཀྱི་".repeat(40),
  Arabic: "إِنَّ ٱللَّٰهَ ".repeat(40),
  Japanese: "蔵書印と活版印刷の見本帳を集めた長い名前の棚、".repeat(40),
  emoji: "\u{1F600}\u{1F3F3}\uFE0F\u200D\u{1F308}".repeat(40),
};
/** Forty characters, the most the way up shows: where there is little room they take three lines. */
const WIDE = "蔵書印と活版印刷の見本帳を集めた長い名前の棚、京都と東京と大阪の古書店から集めた。";

const name = (page: Page) => page.locator("h1.sq-shell-head-name");
const lines = (h1: Locator) =>
  h1.evaluate((el) => {
    const line = Number.parseFloat(getComputedStyle(el).lineHeight);
    return { seen: el.clientHeight / line, all: Math.round(el.scrollHeight / line) };
  });

/** Motion, inside Typography, each renamed as another client of the core would. */
async function inside(page: Page, named: { up?: string; own?: string }): Promise<void> {
  await openStory(page, "app-collections--opened-parent");
  await page
    .getByRole("navigation", { name: "Inside Typography" })
    .getByRole("link", { name: "Motion, 2 items" })
    .click();
  await expect(name(page)).toHaveText("Typography / Motion");
  // Nothing under the pointer lights as the name changes.
  await page.mouse.move(1, 1);
  await rename(page, "Typography", named.up);
  await rename(page, "Motion", named.own);
}
async function rename(page: Page, from: string, to: string | undefined): Promise<void> {
  if (!to) return;
  await page.evaluate(
    async ([from, to]) => {
      const client = window.__collectionsMock?.client;
      const list = (await client?.call("collections.list"))?.collections ?? [];
      const id = list.find((c) => c.name === from)?.id;
      const name = [...to].slice(0, 200).join("").trim();
      if (id) await client?.call("collections.update", { id, name });
    },
    [from, to] as const,
  );
  await expect(name(page)).not.toContainText(from);
}

/** The name as it is drawn, with the room around it; `below` its foot, 6 px as at its sides. */
async function drawn(page: Page, below = 6): Promise<Buffer> {
  const box = await name(page).boundingBox();
  if (!box) throw new Error("no name");
  const [width, height] = [box.width + 12, box.height + 6 + below];
  const clip = { x: box.x - 6, y: box.y - 6, width, height };
  return page.screenshot({ clip, animations: "disabled" });
}

/** The lines of what comes before the cut, and the line on which what is past it begins. */
const ends = (page: Page) =>
  name(page).evaluate((el) => {
    const { top } = el.getBoundingClientRect();
    const line = Number.parseFloat(getComputedStyle(el).lineHeight);
    const past = el.querySelector(".sq-shell-head-past");
    if (!past) return "nothing is past it";
    const range = document.createRange();
    const linesOf = () => {
      const middles = [...range.getClientRects()].filter((r) => r.height > 0 && r.width > 0);
      const all = middles.map((r) => Math.floor((r.top + r.height / 2 - top) / line) + 1);
      return [Math.min(...all), Math.max(...all)];
    };
    range.setStart(el, 0);
    range.setEndBefore(past);
    const before = linesOf();
    range.setStartBefore(past);
    range.setEnd(el, el.childNodes.length);
    return { before, from: linesOf()[0] };
  });

test("the ring of the way up is whole: above a stack, a change, a collection", async ({ page }) => {
  const way = name(page).locator("a, button");
  const looks = async (what: string) => {
    const bare = await drawn(page);
    await page.keyboard.press("Tab");
    await way.focus();
    await expect(way).toBeFocused();
    const ring = await drawn(page);
    expect(ring.equals(bare), `${what}: has a ring`).toBe(false);
    const open = await page.addStyleTag({
      content: ".sq-shell-head-name { clip-path: none !important; overflow: visible !important; }",
    });
    expect((await drawn(page)).equals(ring), `${what}: nothing cuts it`).toBe(true);
    await open.evaluate((el) => (el as Element).remove());
  };
  for (const story of ["app-runs--opened", "app-agents-at-work--line-opened"]) {
    await openStory(page, story);
    await looks(story);
  }
  await inside(page, {});
  await looks("one line");
  await inside(page, { up: WIDE, own: TALL.Japanese });
  await page.addStyleTag({ content: ".sq-shell-head { right: auto; width: 440px }" });
  const last = await way.evaluate((el) => [...el.getClientRects()].at(-1)?.bottom ?? 0);
  const foot = await name(page).evaluate((el) => el.getBoundingClientRect().bottom);
  expect(Math.abs(last - foot), "the way up ends on the third line").toBeLessThan(4);
  await looks("the third line");
});

for (const [script, own] of Object.entries(TALL))
  test(`nothing of a fourth line shows: ${script}`, async ({ page }) => {
    await inside(page, { up: own, own });
    const css = await page.addStyleTag({ content: "/* set below */" });
    const style = (text: string) =>
      css.evaluate((el, text) => {
        el.textContent = text;
      }, text);
    // Room for so little that every script needs more than three lines, and then for less.
    const room = (width: number) => `.sq-shell-head { right: auto; width: ${width}px }`;
    for (const width of [340, 300]) {
      await style(room(width));
      await expect.poll(async () => (await lines(name(page))).all).toBeGreaterThan(3);
      expect((await lines(name(page))).seen).toBe(3);
    }
    const as = await drawn(page);
    const upper = await drawn(page, -16);
    await style(`${room(300)} .sq-shell-head-past { opacity: 0 }`);
    expect((await drawn(page)).equals(as), "what is past the third line is out of sight").toBe(
      true,
    );
    // In its line again, it is all of what comes after the third, and nothing else had moved.
    await style(`${room(300)} .sq-shell-head-past { top: 0 }`);
    expect((await drawn(page, -16)).equals(upper), "the lines before it stand as they did").toBe(
      true,
    );
    expect(await ends(page)).toEqual({ before: [1, 3], from: 4 });
  });

// Thai has no spaces to break at: where a word ends is worked out from the words around it.
test("the third line ends at the cut in every width, after any other", async ({ page }) => {
  await inside(page, { up: TALL.Thai, own: TALL.Thai });
  const css = await page.addStyleTag({ content: "/* set below */" });
  for (let width = 340; width > 220; width -= 6) {
    await css.evaluate((el, width) => {
      el.textContent = `.sq-shell-head { right: auto; width: ${width}px } .sq-shell-head-past { top: 0 }`;
    }, width);
    await expect.poll(() => ends(page), `${width} px`).toEqual({ before: [1, 3], from: 4 });
  }
});

test("a name of three lines or fewer is all in its place, also after a longer one", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 800 });
  await inside(page, { up: WIDE, own: WIDE + WIDE });
  const words = await name(page).textContent();
  const past = page.locator(".sq-shell-head-past");
  await expect(past).toHaveCount(1);
  await page.setViewportSize({ width: 1700, height: 800 });
  await expect.poll(async () => (await lines(name(page))).all).toBeLessThan(4);
  await expect(past).toHaveCount(0);
  await page.setViewportSize({ width: 720, height: 800 });
  await expect(past).toHaveCount(1);
  expect(await name(page).textContent()).toBe(words);
  await name(page).getByRole("link").click();
  await expect(name(page).getByRole("link")).toHaveCount(0);
  await expect(past).toHaveCount(0);
});
