import { expect, type Page, test } from "@playwright/test";
import { emsWide } from "../../../../packages/app/src/shell/focusPage.ts";
import { openStory } from "../helpers/story.ts";

// A save without a picture opens as what it is. The stories' stand-in host
// (src/shell/FocusWithoutPictures.stories.tsx) gives no address for a note or a link and one that
// fails to load for a file and a frameless video, as the real core does.

test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 1280, height: 800 } });

const story = (name: string) => `app-focused-view-without-pictures--${name}`;
const dialog = (page: Page) => page.getByRole("dialog");
const counter = (page: Page) => page.locator(".sq-focus-count");
const idOf = (page: Page, which: string) =>
  page.evaluate((c) => String(window.__focusWithoutPictures?.ids[c as "note"]), which);
const calls = (page: Page) => page.evaluate(() => window.__hostMock?.calls ?? []);

async function useFakeHost(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__useFakeHost = true;
  });
}

/** Opens the named save from its card, as Return does. */
async function openCase(page: Page, which: string): Promise<void> {
  const id = await idOf(page, which);
  await page.evaluate((i) => {
    const ctl = window.__squurlShell?.grid?.controller;
    const idx = ctl?.rows.indexOf(i as never) ?? -1;
    const c = document.querySelector<HTMLElement>(`.sq-grid [data-idx='${idx}']`);
    c?.focus();
    c?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  }, id);
  await expect(dialog(page)).toBeVisible();
}

/** No zoom capsule at all, not a greyed one (looks pass, fault 1); the counter keeps its place. */
async function expectZoomOff(page: Page): Promise<void> {
  await expect(page.getByRole("group", { name: "Items" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Zoom" })).toHaveCount(0);
  await expect(page.locator(".sq-focus-zoom")).toHaveCount(0);
  // The morph's image (empty or broken) never shows.
  await expect(page.locator(".sq-morph-image")).toHaveCSS("visibility", "hidden");
  await page.keyboard.press("ControlOrMeta+=");
  await expect(page.locator(".sq-focus-overview")).toHaveCount(0);
  await expect(page.locator(".sq-focus-zoom")).toHaveCount(0);
}

test("a note opens as a page: its title and text in the accessibility tree, zoom off", async ({
  page,
}) => {
  await openStory(page, story("note"));
  const sheet = page.locator(".sq-focus-page[data-kind='note']");
  // Its title is the label's while the label shows, and the page's own once it does not.
  const title = page.getByRole("complementary", { name: "Inspector" }).getByLabel("Title");
  await expect(title).toHaveValue("Kerning notes");
  await expect(sheet.getByRole("heading")).toHaveCount(0);
  await page.keyboard.press("Meta+i");
  await expect(sheet.getByRole("heading", { name: "Kerning notes" })).toBeVisible();
  await page.keyboard.press("Meta+i");
  await expect(sheet.getByRole("heading")).toHaveCount(0);
  await expect(sheet.getByRole("textbox", { name: "Note" })).toHaveValue(
    /The pair r and n reads as m/,
  );
  await expect(dialog(page)).toHaveAccessibleName("Kerning notes");
  await expectZoomOff(page);
});

/** A box's middle, its distance from the room's middle each way, and the room. */
async function placeOf(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  const room = await page.locator(".sq-focus-page-scroll").boundingBox();
  if (!box || !room) throw new Error("no page");
  return {
    box,
    dx: Math.abs(box.x + box.width / 2 - (room.x + room.width / 2)),
    dy: Math.abs(box.y + box.height / 2 - (room.y + room.height / 2)),
  };
}

test("a note reads from the stage's top third; a link sits where a picture at Fit does", async ({
  page,
}) => {
  // A note set as reading text starts in the top third, long or short, and scrolls on
  // from there; a link's card keeps a picture's place at Fit.
  await openStory(page, story("note"));
  const note = await placeOf(page, ".sq-focus-page[data-kind='note']");
  const room = await page.locator(".sq-focus-page-scroll").boundingBox();
  if (!room) throw new Error("no room");
  expect(note.dx).toBeLessThanOrEqual(1);
  expect(note.box.y - room.y).toBeGreaterThanOrEqual(64);
  expect(note.box.y - room.y).toBeLessThan(room.height / 3);
  // Set large on the bare ground, no card; reading type once it is long, a step down when narrow.
  await expect(page.locator(".sq-focus-page")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const text = page.locator(".sq-focus-page-text");
  const type = () =>
    text.evaluate((el) => `${getComputedStyle(el).fontSize}/${getComputedStyle(el).lineHeight}`);
  expect(await type()).toBe("22px/34px");
  expect((await text.boundingBox())?.width).toBeLessThanOrEqual(560);
  await openStory(page, story("link-no-title"));
  const link = await placeOf(page, ".sq-focus-page[data-kind='link']");
  expect(link.dx).toBeLessThanOrEqual(1);
  expect(link.dy).toBeLessThanOrEqual(1);
  // On a sheet in a page's shape, as wide as its words and its room allow.
  expect(link.box.width / link.box.height).toBeCloseTo(1.6, 1);
  // Its site is as large as it can be on one line, whatever letters it has.
  const site = page.locator(".sq-focus-page-address > bdi").first();
  const sheet = page.locator(".sq-focus-page[data-kind='link']");
  for (const name of [
    "ok.ai",
    "example.org",
    "mmwwmmww.com",
    "illinitillit.it",
    "MÜNCHEN-WEB.DE",
  ]) {
    const ems = emsWide(name);
    const { lines, fills } = await sheet.evaluate(
      (el, [text, wide]) => {
        const own = el.querySelector<HTMLElement>(".sq-focus-page-address > bdi");
        if (!own) throw new Error("no site");
        el.style.setProperty("--ems", wide);
        own.textContent = text;
        const range = document.createRange();
        range.selectNodeContents(own);
        const { fontSize, lineHeight } = getComputedStyle(own);
        const free = fontSize !== "184px";
        return {
          lines: Math.round(own.offsetHeight / Number.parseFloat(lineHeight)),
          fills: free ? range.getBoundingClientRect().width / own.offsetWidth : 1,
        };
      },
      [name, ems.toFixed(2)] as const,
    );
    expect(lines, name).toBe(1);
    expect(fills, name).toBeGreaterThan(0.8);
  }
  await expect(site).toBeVisible();
  await openStory(page, story("link"));
  // Taller than the room: from the same top as a short note, its first line first.
  await openStory(page, story("note-longest"));
  const longest = await page.locator(".sq-focus-page[data-kind='note']").boundingBox();
  expect(longest?.y).toBe(note.box.y);
  expect(await type()).toBe("17px/28px");
  await page.setViewportSize({ width: 720, height: 800 });
  await page.keyboard.press("Meta+i");
  await expect.poll(type).toBe("16px/26px");
  // Its lines break anew in the narrower room, and the field grows with them: none is cut.
  await expect
    .poll(() => text.evaluate((el) => Math.abs(el.scrollHeight - el.clientHeight)))
    .toBeLessThanOrEqual(1);
});

/** The words selected in the note's field. */
const fieldSelection = (page: Page) =>
  page
    .getByRole("textbox", { name: "Note" })
    .evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));

test("a note's words are selected as text in the page's own field", async ({ page }) => {
  await openStory(page, story("note"));
  const box = await page.locator(".sq-focus-page-text").boundingBox();
  if (!box) throw new Error("no text");
  await page.mouse.move(box.x + 1, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height - 4, { steps: 8 });
  await page.mouse.up();
  const selected = await fieldSelection(page);
  expect(selected).toContain("Kerning notes: tighten the wordmark");
  expect(selected).toContain("phone");
  // A drag inside the page selects; it never closes the view.
  await expect(dialog(page)).toBeVisible();
});

test("a selection let go beside the page keeps the view open; a click there closes it", async ({
  page,
}) => {
  await openStory(page, story("note"));
  const text = await page.locator(".sq-focus-page-text").boundingBox();
  const sheet = await page.locator(".sq-focus-page").boundingBox();
  const room = await page.locator(".sq-focus-page-scroll").boundingBox();
  if (!text || !sheet || !room) throw new Error("no page");
  // Halfway between the room's edge and the sheet's: the sheet nearly fills the room.
  const beside = { x: (room.x + sheet.x) / 2, y: text.y + 4 };
  await page.mouse.move(text.x + 200, beside.y);
  await page.mouse.down();
  await page.mouse.move(beside.x, beside.y, { steps: 8 });
  await page.mouse.up();
  expect(await fieldSelection(page)).toContain("Kerning");
  // The view closes in the click itself, so a frame later it would be gone.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
  await expect(counter(page)).toBeVisible();
  await page.mouse.click(beside.x, beside.y);
  await expect(dialog(page)).toHaveCount(0);
});

test("a click beside a file closes the view", async ({ page }) => {
  await openStory(page, story("file"));
  const panel = await page.locator(".sq-focus-page").boundingBox();
  if (!panel) throw new Error("no file");
  await page.mouse.click(panel.x + panel.width / 2, panel.y - 40);
  await expect(dialog(page)).toHaveCount(0);
});

test("a note's words show once: edited on its page, the Inspector has no Note", async ({
  page,
}) => {
  await openStory(page, story("note"));
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByRole("heading", { name: "Note" })).toHaveCount(0);
  await expect(inspector.getByRole("textbox", { name: "Note" })).toHaveCount(0);
  await expect(inspector).not.toContainText("The pair r and n");
  const note = page.locator(".sq-focus-page").getByRole("textbox", { name: "Note" });
  await note.click();
  await note.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(el.value.length, el.value.length),
  );
  // Typing belongs to the field: arrows and Space never step or close the view.
  await note.pressSequentially(" Then");
  await note.press("ArrowLeft");
  await note.press("ArrowRight");
  await note.pressSequentially(" the captions.");
  await expect(counter(page)).toHaveText("1 of 39");
  await note.press("ControlOrMeta+Enter");
  await expect(page.locator(".sq-toast", { hasText: "Saved the note" })).toBeVisible();
  // Saved in the core: away and back, the page reads it.
  await page.keyboard.press("ArrowRight");
  await expect(counter(page)).toHaveText("2 of 39");
  await page.keyboard.press("ArrowLeft");
  await expect(note).toHaveValue(/phone screens\. Then the captions\.$/);
  // Escape puts back what the field opened with, and leaves the view open.
  await note.click();
  await note.pressSequentially(" Not this.");
  await note.press("Escape");
  await expect(note).toHaveValue(/Then the captions\.$/);
  await expect(page.locator(".sq-morph")).toBeVisible();
});

test("a long note scrolls by wheel and keys; ← still steps, Escape closes at once", async ({
  page,
}) => {
  await openStory(page, story("note-longest"));
  const scroller = page.locator(".sq-focus-page-scroll");
  const top = () => scroller.evaluate((el) => el.scrollTop);
  expect(await top()).toBe(0);
  const box = await page.locator(".sq-focus-page").boundingBox();
  await page.mouse.move((box?.x ?? 0) + 100, 400);
  await page.mouse.wheel(0, 300);
  await expect.poll(top).toBeGreaterThan(100);
  const afterWheel = await top();
  await page.keyboard.press("PageDown");
  await expect.poll(top).toBe(afterWheel + 800 - 96);
  await page.keyboard.press("ArrowDown");
  await expect.poll(top).toBe(afterWheel + 800 - 96 + 80);
  await page.keyboard.press("ArrowUp");
  await expect.poll(top).toBe(afterWheel + 800 - 96);
  await expect(counter(page)).toHaveText("5 of 39");
  await page.keyboard.press("ArrowLeft");
  await expect(counter(page)).toHaveText("4 of 39");
  await expect(page.getByRole("textbox", { name: "Note" })).toHaveValue("");
  // A note with neither title nor text fits: Escape closes at once (there is no Fit to return to).
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
});

test("a short note's ↓ steps by grid row, as a picture at Fit does", async ({ page }) => {
  await openStory(page, story("note"));
  await expect(counter(page)).toHaveText("1 of 39");
  await page.keyboard.press("ArrowDown");
  await expect(counter(page)).not.toHaveText("1 of 39");
});

test("a link opens as its address, whose Open Link asks the host once", async ({ page }) => {
  await useFakeHost(page);
  await openStory(page, story("link"));
  const card = page.locator(".sq-focus-page[data-kind='link']");
  const title = page.getByRole("complementary", { name: "Inspector" }).getByLabel("Title");
  await expect(title).toHaveValue("Type specimens from the foundry archive");
  await expect(card.locator(".sq-focus-page-address")).toHaveText(
    "example.com/specimens/archive/2026/poster-type",
  );
  await expectZoomOff(page);
  await card.getByRole("button", { name: "Open Link" }).dblclick();
  await expect
    .poll(async () => (await calls(page)).filter(([c]) => c === "openExternal"))
    .toEqual([
      ["openExternal", "https://www.example.com/specimens/archive/2026/poster-type?ref=feed"],
    ]);
});

test("an untitled link shows its address once, and offers a title", async ({ page }) => {
  await openStory(page, story("link-no-title"));
  const card = page.locator(".sq-focus-page[data-kind='link']");
  await expect(card.locator(".sq-focus-page-address")).toHaveText("example.org/type-specimens");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).not.toContainText("example.org");
  const title = inspector.getByRole("textbox", { name: "Title" });
  await expect(title).toHaveCount(0);
  // Asked for and left empty, it goes, and focus is back on the offer; written, it stays.
  const offer = inspector.getByRole("button", { name: "Add a Title" });
  await offer.click();
  await expect(title).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(title).toHaveCount(0);
  await expect(offer).toBeFocused();
  await page.keyboard.press("Enter");
  await title.pressSequentially("Specimens");
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-toast", { hasText: "Renamed" })).toBeVisible();
  await expect(title).toHaveValue("Specimens");
  await expect(offer).toHaveCount(0);
});

test("a file opens as its type and name, whose buttons reach the host with its id", async ({
  page,
}) => {
  await useFakeHost(page);
  await openStory(page, story("file"));
  const panel = page.locator(".sq-focus-page[data-kind='file']");
  await expect(panel).toContainText("moodboard-assets.zip");
  // Its facts are the label's, which does not name it again.
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toContainText("File · ZIP · 2.1 MB");
  await expect(inspector).not.toContainText("moodboard-assets.zip");
  await expect(inspector.getByRole("button", { name: "Show in Finder" })).toHaveCount(0);
  await expectZoomOff(page);
  const id = await idOf(page, "file");
  await panel.getByRole("button", { name: "Open in Preview" }).click();
  await panel.getByRole("button", { name: "Show in Finder" }).click();
  await expect
    .poll(async () => (await calls(page)).filter(([c]) => c === "openFile" || c === "reveal"))
    .toEqual([
      ["openFile", id],
      ["reveal", id],
    ]);
});

test("the file's first button says default app until the host names the app", async ({ page }) => {
  await useFakeHost(page);
  await page.addInitScript(() => {
    const check = setInterval(() => {
      if (!window.__hostMock) return;
      window.__hostMock.hold = "defaultApp";
      clearInterval(check);
    });
  });
  await openStory(page, story("closed"));
  await openCase(page, "file");
  const first = page.locator(".sq-focus-page .sq-button").first();
  await expect(first).toHaveText("Open in Default App");
  await page.evaluate(() => window.__hostMock?.release());
  await expect(first).toHaveText("Open in Preview");
});

test("a file that is not opened from Squurl is shown in Finder alone", async ({ page }) => {
  await useFakeHost(page);
  await page.addInitScript(() => {
    const check = setInterval(() => {
      if (!window.__hostMock) return;
      window.__hostMock.appName = false;
      clearInterval(check);
    });
  });
  await openStory(page, story("closed"));
  await openCase(page, "file");
  await expect(page.locator(".sq-focus-page .sq-button")).toHaveText(["Show in Finder"]);
});

test("a picture too large to be shown says so, and opens in its app", async ({ page }) => {
  await useFakeHost(page);
  await openStory(page, story("too-large"));
  const panel = page.locator(".sq-focus-page[data-kind='file']");
  await expect(panel).toContainText("station-map.png");
  await expect(panel).toContainText("This picture is too large to show here");
  await expectZoomOff(page);
  const id = await idOf(page, "large");
  await panel.getByRole("button", { name: "Open in Preview" }).click();
  await panel.getByRole("button", { name: "Show in Finder" }).click();
  await expect
    .poll(async () => (await calls(page)).filter(([c]) => c === "openFile" || c === "reveal"))
    .toEqual([
      ["openFile", id],
      ["reveal", id],
    ]);
  // The next save is shown as ever, and back again it still says so.
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".sq-focus-page")).toHaveCount(0);
  await expect(page.locator(".sq-morph-image")).toHaveCSS("visibility", "visible");
  await page.keyboard.press("ArrowLeft");
  await expect(panel).toContainText("This picture is too large to show here");
});

test("in a browser a file has no buttons", async ({ page }) => {
  await openStory(page, story("file-in-browser"));
  await expect(page.locator(".sq-focus-page")).toContainText("moodboard-assets.zip");
  await expect(page.locator(".sq-focus-page .sq-button")).toHaveCount(0);
});

test("a missing file shows MF1's panel and no page; a frameless video FV1's", async ({ page }) => {
  await useFakeHost(page);
  await openStory(page, story("missing-file"));
  await expect(
    page.locator(".sq-focus-failed").getByRole("button", { name: "Move to Trash" }),
  ).toBeVisible();
  await expect(page.locator(".sq-focus-page")).toHaveCount(0);
  await openStory(page, story("video-no-frame"));
  await expect(page.locator(".sq-focus-failed")).toContainText("cannot be played");
  await expect(page.locator(".sq-focus-page")).toHaveCount(0);
});

test("reduced motion: the page shows at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStory(page, story("closed"));
  await openCase(page, "note");
  const scroller = page.locator(".sq-focus-page-scroll");
  await expect(scroller).toHaveCSS("animation-name", "none");
  await expect(page.locator(".sq-focus-page")).toBeVisible();
});

test("the window at its smallest: the page fits the room and clears the controls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 500 });
  await useFakeHost(page);
  await openStory(page, story("closed"));
  await openCase(page, "note");
  const { box, dx } = await placeOf(page, ".sq-focus-page");
  expect(box.width).toBe(560);
  expect(dx).toBeLessThanOrEqual(1);
  // From 19 % of the room's height down.
  expect(box.y).toBe(95);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await openCase(page, "file");
  const panel = await page.locator(".sq-focus-page").boundingBox();
  const button = await page.locator(".sq-focus-corner").boundingBox();
  if (!panel || !button) throw new Error("no panel");
  expect(panel.y).toBeGreaterThan(button.y + button.height);
  expect(panel.x + panel.width).toBeLessThanOrEqual(720);
});

test("a link opened while its picture loads becomes its page once the picture fails for good", async ({
  page,
}) => {
  let refuse = () => {};
  const refused = new Promise<void>((r) => {
    refuse = r;
  });
  await page.route("**/kc2-asked/**", async (route) => {
    await refused;
    await route.fulfill({ status: 404 });
  });
  await openStory(page, story("asked"));
  await openCase(page, "link");
  // Still loading: it opened as a picture does, zoom and all.
  await expect(page.locator(".sq-focus-page")).toHaveCount(0);
  await expect(page.locator(".sq-morph-image")).toHaveCSS("visibility", "visible");
  refuse();
  await expect(page.locator(".sq-focus-page[data-kind='link']")).toBeVisible();
  await expectZoomOff(page);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
});

test("a link whose card has a picture keeps it when only the full size fails", async ({ page }) => {
  const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#4a7"/></svg>`;
  let full = 0;
  await page.route("**/kc2-asked/**", (route) => {
    if (route.request().url().includes("/card.png"))
      return route.fulfill({ contentType: "image/svg+xml", body: picture });
    full += 1;
    return route.fulfill({ status: 404 });
  });
  await openStory(page, story("asked"));
  await openCase(page, "link");
  const image = page.locator(".sq-morph-image");
  await expect(image).toHaveAttribute("src", /\/card\.png/);
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth))
    .toBe(800);
  expect(full).toBeGreaterThan(0);
  // Past the stage's own look at the failure, which is one task after it.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
  await expect(page.locator(".sq-focus-page")).toHaveCount(0);
  await expect(image).toHaveCSS("visibility", "visible");
});

test("a file, a note and a link offer no More Like This in the card's menu (looks pass, fault 5)", async ({
  page,
}) => {
  await openStory(page, story("note"));
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  for (const which of ["file", "note", "link"]) {
    const id = await idOf(page, which);
    const idx = await page.evaluate(
      (i) => window.__squurlShell?.grid?.controller?.rows.indexOf(i as never) ?? -1,
      id,
    );
    expect(idx).toBeGreaterThanOrEqual(0);
    await page.locator(`.sq-grid [data-idx='${idx}']`).click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Move to Trash" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "More Like This" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
});
