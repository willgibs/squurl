import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A save without a picture shows what it is (lane KC1). The stories' stand-in host
// (src/shell/CardsWithoutPictures.stories.tsx) gives no address for a note or a link and one that
// fails to load for the file and the video, as the real core does.

test.describe.configure({ timeout: 180_000 });

type Case = "note" | "noteWord" | "link" | "linkBare" | "file" | "video";
type Box = { x: number; y: number; w: number; h: number };

const idOf = (page: Page, which: Case) =>
  page.evaluate((c) => String(window.__cardsWithoutPictures?.ids[c as Case]), which);

async function card(page: Page, which: Case): Promise<Locator> {
  const id = await idOf(page, which);
  const idx = await page.evaluate(
    (i) => window.__squurlShell?.grid?.controller.rows.indexOf(i as never) ?? -1,
    id,
  );
  return page.locator(`.sq-grid [data-idx='${idx}']`);
}

/** The visible parts of a card's words: each text line, clipped to its element and the layer. */
const wordBoxes = (c: Locator): Promise<Box[]> =>
  c.evaluate((el) => {
    const layer = el.querySelector(".sq-grid-words");
    if (!layer) return [];
    const clip = (a: DOMRect, b: DOMRect) => {
      const x = Math.max(a.left, b.left);
      const y = Math.max(a.top, b.top);
      const r = Math.min(a.right, b.right);
      const btm = Math.min(a.bottom, b.bottom);
      return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
    };
    const out: Box[] = [];
    const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent?.trim()) continue;
      const parent = (n.parentElement as Element).getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        const inParent = clip(r, parent);
        const seen =
          inParent &&
          clip(
            new DOMRect(inParent.x, inParent.y, inParent.w, inParent.h),
            layer.getBoundingClientRect(),
          );
        if (seen) out.push(seen);
      }
    }
    return out;
  });

const boxOf = async (l: Locator): Promise<Box> => {
  const b = await l.boundingBox();
  if (!b) throw new Error("no box");
  return { x: b.x, y: b.y, w: b.width, h: b.height };
};
const meets = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Box, b: Box) =>
  a.x >= b.x - 0.5 &&
  a.y >= b.y - 0.5 &&
  a.x + a.w <= b.x + b.w + 0.5 &&
  a.y + a.h <= b.y + b.h + 0.5;

test("every card without a picture shows its words inside it, on the fill, named by its label", async ({
  page,
}) => {
  await openStory(page, "app-cards-without-pictures--mixed");
  // The six, and any note or link the seed placed among the first cards.
  await expect(page.locator(".sq-grid-card[data-words]").nth(5)).toBeAttached();
  const cases: Case[] = ["note", "noteWord", "link", "linkBare", "file", "video"];
  for (const which of cases) {
    const c = await card(page, which);
    await expect(c).toHaveAttribute("data-words", "");
    await expect(c.locator(".sq-grid-words")).toBeVisible();
    await expect(c.locator(".sq-grid-words")).toHaveAttribute("aria-hidden", "true");
    // The ground is the fill, never the row's random color.
    expect(await c.evaluate((el) => (el as HTMLElement).style.backgroundColor)).toBe("");
    const words = await wordBoxes(c);
    expect(words.length).toBeGreaterThan(0);
    const box = await boxOf(c);
    for (const w of words) expect(inside(w, box), `${which} words inside`).toBe(true);
  }
  await expect(await card(page, "note")).toHaveAttribute("aria-label", "Kerning notes");
  await expect((await card(page, "note")).locator(".sq-card-words-text")).toContainText(
    "Kerning notes: tighten",
  );
  await expect(await card(page, "noteWord")).toHaveAttribute("aria-label", "Kerning");
  await expect(await card(page, "linkBare")).toHaveAttribute(
    "aria-label",
    "example.org/type-specimens",
  );
  await expect((await card(page, "linkBare")).locator(".sq-card-words-title")).toHaveText(
    "example.org/type-specimens",
  );
  await expect((await card(page, "link")).locator(".sq-card-words-meta")).toHaveText("example.com");
  await expect((await card(page, "file")).locator(".sq-card-words-meta")).toHaveText(
    "File · MKV · 2.1 MB",
  );
  const name = await (await card(page, "file")).locator(".sq-card-words-name").textContent();
  expect(name).toMatch(/^festival-poster.*….*v12\.mkv$/);
  await expect((await card(page, "video")).locator(".sq-card-words-meta")).toHaveText(
    "Video · AVI · 117 KB",
  );
  // The file nobody could measure (0 by 0) is a plain card, its words' height at Medium (115 px:
  // lane CD1), and so is a link with no picture (lane LS1) and a note of a word, which the core
  // sizes by its length (lane NS1); the long note is 4 by 3, the video keeps its own 16 by 9.
  for (const plain of ["file", "link", "linkBare", "noteWord"] as const) {
    expect(Math.round((await boxOf(await card(page, plain))).h)).toBe(115);
  }
  const long = await boxOf(await card(page, "note"));
  expect(Math.abs(long.w / long.h - 4 / 3)).toBeLessThan(0.02);
  const video = await boxOf(await card(page, "video"));
  expect(Math.abs(video.w / video.h - 16 / 9)).toBeLessThan(0.02);
  // The long note's words run on past its last whole line into the room under it, where they fade
  // out (no ellipsis); the word ends above that room, so nothing of it fades.
  const words = async (which: Case) =>
    (await card(page, which)).locator(".sq-card-words-text").evaluate((el) => {
      const style = getComputedStyle(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      return {
        solid: Number.parseFloat(style.getPropertyValue("--sq-card-words-solid")),
        box: el.clientHeight,
        text: range.getBoundingClientRect().height,
        mask: style.maskImage || style.webkitMaskImage,
        clamp: style.webkitLineClamp,
      };
    });
  const cut = await words("note");
  expect(cut.mask).toContain("gradient");
  expect(cut.clamp).toBe("none");
  expect(cut.box - cut.solid).toBeGreaterThanOrEqual(15); // 0.7 of Medium's 21 px line
  expect(cut.text).toBeGreaterThan(cut.box);
  const whole = await words("noteWord");
  expect(whole.text).toBeLessThanOrEqual(whole.solid);
});

test("a Small card stands its kind's glyph at the top and its words at the foot", async ({
  page,
}) => {
  await openStory(page, "app-cards-without-pictures--small");
  const cards = page.locator(".sq-grid-card[data-words]:has(.sq-card-words-glyph)");
  // The file, the video and the two links.
  await expect(cards.nth(3)).toBeAttached();
  for (const c of await cards.all()) {
    const layer = c.locator(".sq-grid-words");
    await expect(layer.locator(".sq-card-words-glyph svg")).toHaveCount(1);
    const box = await boxOf(c);
    const glyph = await boxOf(layer.locator(".sq-card-words-glyph"));
    const end = await boxOf(layer.locator(".sq-card-words-end"));
    expect(glyph.y - box.y).toBeLessThan(16);
    expect(box.y + box.h - (end.y + end.h)).toBeLessThan(16);
    expect(end.y).toBeGreaterThanOrEqual(glyph.y + glyph.h);
    for (const w of await wordBoxes(c)) expect(inside(w, box)).toBe(true);
  }
  // A file's name has two lines at Small, as at Medium, over its line (lane LF2).
  const name = (await card(page, "file")).locator(".sq-card-words-name");
  const rows = await name.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.y))).size;
  });
  expect(rows).toBe(2);
});

test("a selected card's tick never meets its first line", async ({ page }) => {
  await openStory(page, "app-cards-without-pictures--selected");
  for (const which of ["link", "file"] as const) {
    const c = await card(page, which);
    const tick = await boxOf(c.locator(".sq-grid-tick"));
    const words = await wordBoxes(c);
    for (const w of words) expect(meets(w, tick), `${which} tick`).toBe(false);
  }
});

test("the Trash's caption sits in empty ground, and a missing file says so in its words", async ({
  page,
}) => {
  await openStory(page, "app-cards-without-pictures--trash");
  const trashed = await card(page, "file");
  const caption = await boxOf(trashed.locator(".sq-grid-caption"));
  await expect(trashed.locator(".sq-grid-caption")).toHaveCSS("opacity", "1");
  for (const w of await wordBoxes(trashed)) expect(meets(w, caption)).toBe(false);

  await openStory(page, "app-cards-without-pictures--missing");
  const missing = await card(page, "file");
  await expect(missing).toHaveAttribute("data-missing", "");
  await expect(missing).toHaveAttribute("data-words", "");
  await expect(missing.locator(".sq-grid-words")).toContainText("File missing");
  await expect(missing.locator(".sq-grid-missing")).toHaveCount(0);
});

test("a picture that arrives after a failed one replaces the words", async ({ page }) => {
  await openStory(page, "app-cards-without-pictures--mixed");
  const video = await card(page, "video");
  await expect(video).toHaveAttribute("data-words", "");
  await expect(video.locator("img")).toHaveCount(0);
  const id = await idOf(page, "video");
  await page.evaluate((i) => window.__cardsWithoutPictures?.fix(i as never), id);
  await expect(video.locator("img[data-loaded]")).toHaveCount(1);
  await expect(video).not.toHaveAttribute("data-words", "");
  // The words, if still drawn, are covered: hidden under the loaded picture.
  const layer = video.locator(".sq-grid-words");
  if ((await layer.count()) > 0) await expect(layer).toHaveCSS("opacity", "0");
});
