import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A save without a picture shows what it is. The stories' stand-in host
// (src/shell/CardsWithoutPictures.stories.tsx) gives no address for a note or a link and one that
// fails to load for the file and the video, as the real core does.

test.describe.configure({ timeout: 180_000 });

type Case = "note" | "noteWord" | "link" | "linkBare" | "file" | "video";
type Box = { x: number; y: number; w: number; h: number };
/** The notes of the Notes stories. */
const NOTES = 18;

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
  // Longer than its card, it is its opening: the title large, and what follows.
  await expect((await card(page, "note")).locator(".sq-card-note-lead")).toHaveText(
    "Kerning notes",
  );
  await expect((await card(page, "note")).locator(".sq-card-note-rest")).toContainText(
    "Kerning notes: tighten",
  );
  await expect(await card(page, "noteWord")).toHaveAttribute("aria-label", "Kerning");
  await expect(await card(page, "linkBare")).toHaveAttribute(
    "aria-label",
    "example.org/type-specimens",
  );
  const bare = await card(page, "linkBare");
  await expect(bare.locator(".sq-card-head")).toHaveText("example.org/type-specimens");
  await expect(bare.locator(".sq-card-head b")).toHaveText("example.org");
  await expect(bare.locator(".sq-card-foot")).toHaveText("Link");
  await expect((await card(page, "link")).locator(".sq-card-foot")).toHaveText("example.com");
  const file = await card(page, "file");
  await expect(file.locator(".sq-card-lead")).toHaveText("MKV");
  await expect(file.locator(".sq-card-foot")).toHaveText("2.1 MB");
  expect(await file.locator(".sq-card-name").textContent()).toMatch(
    /^festival-poster.*….*v12\.mkv$/,
  );
  const reel = await card(page, "video");
  await expect(reel.locator(".sq-card-lead")).toHaveText("AVI");
  await expect(reel.locator(".sq-card-foot")).toHaveText("Video · 117 KB");
  // The file nobody could measure (0 by 0) is a plain card, its words' height at Medium (122 px),
  // and so is a link with no picture; the video keeps its own 16 by 9.
  for (const plain of ["file", "link", "linkBare"] as const) {
    expect(Math.round((await boxOf(await card(page, plain))).h)).toBe(122);
  }
  const video = await boxOf(reel);
  expect(Math.abs(video.w / video.h - 16 / 9)).toBeLessThan(0.02);
});

/** A note's words as drawn: how tall they are, and how much of the card's height they leave. */
const noteOf = (c: Locator) =>
  c.evaluate((el) => {
    const words = el.querySelector(".sq-card-words") as HTMLElement;
    const text = el.querySelector(".sq-card-note-text") as HTMLElement;
    const style = getComputedStyle(words);
    const range = document.createRange();
    range.selectNodeContents(text);
    const room =
      words.clientHeight -
      Number.parseFloat(style.paddingTop) -
      Number.parseFloat(style.paddingBottom);
    return {
      line: Number.parseFloat(getComputedStyle(text).lineHeight),
      text: range.getBoundingClientRect().height,
      room,
      box: text.clientHeight,
      title: el.querySelector(".sq-card-note-title")?.clientHeight ?? 0,
      solid: Number.parseFloat(getComputedStyle(text).getPropertyValue("--sq-card-solid")),
    };
  });

test("a note's card is never taller than wide, and only one that is longer fades", {
  tag: "@mac",
}, async ({ page }) => {
  for (const [story, width] of [
    ["notes", 1280],
    ["notes-small", 1280],
    ["notes-small", 720],
    ["notes-large", 1280],
  ] as const) {
    await page.setViewportSize({ width, height: 2400 });
    await openStory(page, `app-cards-without-pictures--${story}`);
    const notes = page.locator(".sq-grid-card:has(.sq-card-note)");
    await expect(notes.nth(NOTES - 1)).toBeAttached();
    let cut = 0;
    for (const c of await notes.all()) {
      const says = `${story} at ${width}: ${(await c.textContent())?.slice(0, 30)}`;
      const box = await boxOf(c);
      expect(box.h, says).toBeLessThanOrEqual(box.w);
      if ((await c.locator("[data-cut]").count()) > 0) {
        // Its words go on past the card's foot, where they fade out.
        cut++;
        const { inside, room } = await c.locator("[data-cut]").evaluate((el) => ({
          inside: el.scrollHeight,
          room: el.clientHeight,
        }));
        expect(inside, says).toBeGreaterThan(room);
        continue;
      }
      // Every line is drawn whole, and at most one is left over (one word still gets a card two
      // lines tall).
      const n = await noteOf(c);
      expect(n.text, says).toBeLessThanOrEqual(n.solid + 1);
      expect(n.box, says).toBeLessThanOrEqual(n.solid + 1);
      expect(n.room - n.box - n.title, says).toBeLessThanOrEqual(n.line + 1);
    }
    expect(cut, story).toBeGreaterThan(0);
  }
});

test("a file leads with its extension, and its name has two lines at Small", async ({ page }) => {
  await openStory(page, "app-cards-without-pictures--small");
  const cards = page.locator(".sq-grid-card[data-words]:has(.sq-card-foot)");
  // The file, the video and the two links.
  await expect(cards.nth(3)).toBeAttached();
  for (const c of await cards.all()) {
    const box = await boxOf(c);
    const foot = await boxOf(c.locator(".sq-card-foot"));
    expect(box.y + box.h - (foot.y + foot.h)).toBeLessThan(16);
    for (const w of await wordBoxes(c)) expect(inside(w, box)).toBe(true);
  }
  const file = await card(page, "file");
  const lead = await boxOf(file.locator(".sq-card-lead"));
  expect(lead.y - (await boxOf(file)).y).toBeLessThan(16);
  const rows = await file.locator(".sq-card-name").evaluate((el) => {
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
