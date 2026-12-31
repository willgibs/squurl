// The picture-text caption on a card, and the search's words and
// chips in the command palette.
import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { cardsAtRest, openStory } from "../helpers/story.ts";

const expect = baseExpect.configure({ timeout: 60_000 });

const toolbar = (page: Page) => page.locator(".sq-shell-search .sq-search-input");
const palette = (page: Page) => page.locator(".sq-palette-layer[data-open]");
const paletteInput = (page: Page) => palette(page).locator("input");
const captioned = (page: Page) => page.locator(".sq-grid-card[aria-description]");
const matchCalls = (page: Page) =>
  page.evaluate(
    () => window.__searchPaletteMock?.calls().filter((c) => c === "items.matches").length ?? 0,
  );

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-search-palette--${story}`);
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}

test("the caption is on the card found only by its picture's text, and goes with the words", async ({
  page,
}) => {
  await open(page, "picture-text");
  await expect(captioned(page)).toHaveCount(1);
  await expect(captioned(page)).toHaveAttribute(
    "aria-description",
    /^Text in the picture: “HARBOR 26 summer festival on the quay”$/,
  );
  // What is drawn is the quote alone, the found word marked.
  await expect(captioned(page).locator(".sq-card-source mark")).toHaveText("HARBOR");
  await expect(captioned(page).locator(".sq-card-source")).not.toContainText("Text in");
  // The cards found by their titles carry none.
  for (const title of ["Harbor at dusk", "Harbor lights, study"]) {
    await expect(page.getByRole("option", { name: new RegExp(title) })).not.toHaveAttribute(
      "aria-description",
      /.*/,
    );
  }
  // Cmd+K carries the words over.
  await page.keyboard.press("Meta+k");
  await expect(paletteInput(page)).toHaveValue("harbor");
  await paletteInput(page).press("Escape");
  await toolbar(page).fill("");
  // Without a search a card may say its site there instead.
  await expect(page.locator("[aria-description^='Text in the picture']")).toHaveCount(0);
  await expect(page.locator(".sq-grid-card .sq-card-source:not(.sq-grid-caption)")).toHaveCount(0);
});

test("the found word shows on every small card, wherever it stands in the text", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 800 });
  await open(page, "picture-text-cut");
  await expect(captioned(page)).toHaveCount(4);
  const outside = () =>
    captioned(page).evaluateAll((cards) =>
      cards.flatMap((card) => {
        const quote = card.querySelector(".sq-card-quote") as HTMLElement;
        const mark = quote.querySelector("mark");
        const box = quote.getBoundingClientRect();
        const at = mark?.getBoundingClientRect();
        // Where the mark starts is what must be in view: a word wider than the card loses its end.
        const rtl = quote.querySelector("bdi")?.getAttribute("dir") === "rtl";
        const starts = at && (rtl ? at.right : at.left);
        const whole = at && (at.width > box.width - 30 || at.right <= box.right + 0.5);
        return starts !== undefined && starts >= box.left && starts < box.right - 8 && whole
          ? []
          : [quote.textContent];
      }),
    );
  await expect.poll(outside).toEqual([]);
  // A wider window draws wider cards, and the quote is cut to them again.
  const said = () => captioned(page).locator(".sq-card-quote").allTextContents();
  const narrow = await said();
  await page.setViewportSize({ width: 1600, height: 800 });
  await expect.poll(said).not.toEqual(narrow);
  await expect.poll(outside).toEqual([]);
});

test("an answer for words that have changed is dropped", async ({ page }) => {
  await open(page, "picture-text");
  await expect(captioned(page)).toHaveCount(1);
  // The card read "quay" also gets a note, so "lighthouse" finds it by its note alone.
  await page.evaluate(async () => {
    const m = window.__searchPaletteMock;
    if (m) await m.client.call("items.update", { id: m.read[0] as never, note: "lighthouse" });
  });
  await page.evaluate(() => window.__searchPaletteMock?.hold("items.matches"));
  const before = await matchCalls(page);
  await toolbar(page).fill("quay");
  await expect.poll(() => matchCalls(page)).toBeGreaterThan(before);
  const asked = await matchCalls(page);
  await toolbar(page).fill("lighthouse");
  await expect.poll(() => matchCalls(page)).toBeGreaterThan(asked);
  await page.evaluate(() => window.__searchPaletteMock?.release("items.matches"));
  await expect(page.locator(".sq-grid-card")).toHaveCount(1);
  // Guard: a late answer must not land; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(captioned(page)).toHaveCount(0);
});

test("the palette carries the chips over and its first row runs the search", async ({ page }) => {
  await open(page, "palette");
  await expect(paletteInput(page)).toHaveValue("");
  await expect(palette(page).getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await expect(palette(page).getByRole("button", { name: "Remove Images" })).toHaveCount(1);
  const first = palette(page).getByRole("option").first();
  await expect(first).toHaveText(/^Show \d+ items? in the library/);
  await paletteInput(page).fill("render");
  // A typed form makes a chip here too, through the same module.
  await paletteInput(page).fill("render added:last 7");
  // NOT DRAWN: a list of the form's values in the palette; Return takes the first, as in the capsule.
  await expect(palette(page).getByRole("option", { name: "Last 7 days" })).toHaveCount(0);
  await paletteInput(page).press("Enter");
  await expect(paletteInput(page)).toHaveValue("render");
  await expect(
    palette(page).getByRole("button", { name: "Added: Last 7 days. Remove" }),
  ).toHaveCount(1);
  await expect(first).toHaveText(/^Show /);
  const shown = (await first.textContent()) ?? "";
  const n = Number(/Show ([\d,]+)/.exec(shown)?.[1]?.replace(/,/g, ""));
  await paletteInput(page).press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(toolbar(page)).toHaveValue("render");
  await expect(page.getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Added: Last 7 days. Remove" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Remove Images" })).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller?.total ?? -1))
    .toBe(n);
});

test("the first row's count follows the library while the palette is open", async ({ page }) => {
  await open(page, "palette");
  const first = palette(page).getByRole("option").first();
  await expect(first).toHaveText(/^Show \d+ items in the library/);
  const n = Number(/\d+/.exec((await first.textContent()) ?? "")?.[0]);
  // Two of the pictures it counts, by its own search.
  const ids = await page.evaluate(async () => {
    const m = window.__searchPaletteMock;
    const { tags } = (await m?.client.call("tags.list", {})) ?? { tags: [] };
    const tag = tags.find((t) => t.name === "poster");
    const found = await m?.client.call("items.query", {
      filter: { kinds: ["image"], tagIds: tag ? [tag.id] : [] },
      limit: 2,
    });
    return found?.rows.map((r) => r[0]) ?? [];
  });
  expect(ids).toHaveLength(2);
  await page.evaluate(
    (id) => window.__searchPaletteMock?.client.call("items.trash", { ids: [id as never] }),
    ids[0],
  );
  await expect(first).toHaveText(new RegExp(`^Show ${n - 1} items? in the library`));
  // A picture read later changes what a search finds, and only `analysis.ready` says so. That is
  // true of a search with words, which match the text in the picture, and not of one by kind and
  // tag: neither its count nor the grid has a reason to ask again. So the search gets a word, one
  // of the second picture's own.
  const word = await page.evaluate(async (id) => {
    const got = await window.__searchPaletteMock?.client.call("items.get", { ids: [id as never] });
    return /\p{L}{4,}/u.exec(got?.items[0]?.title ?? "")?.[0] ?? "";
  }, ids[1]);
  expect(word).not.toBe("");
  await paletteInput(page).fill(word);
  await expect(paletteInput(page)).toHaveValue(word);
  const worded = await page.evaluate(async (text) => {
    const m = window.__searchPaletteMock;
    const { tags } = (await m?.client.call("tags.list", {})) ?? { tags: [] };
    const tag = tags.find((t) => t.name === "poster");
    const filter = { kinds: ["image" as const], tagIds: tag ? [tag.id] : [], text };
    return (await m?.client.call("items.query", { filter, limit: 1 }))?.total ?? 0;
  }, word);
  expect(worded).toBeGreaterThan(0);
  await expect(first).toHaveText(new RegExp(`^Show ${worded} items? in the library`));
  await page.evaluate((id) => {
    const library = window.__searchPaletteMock?.library;
    const row = library?.tables.item.get(id as never);
    if (!library || !row) throw new Error("no such picture");
    row.trashedAt = library.now();
    library.emit({
      event: "analysis.ready",
      at: new Date().toISOString(),
      itemIds: [row.id],
      truncated: false,
    });
  }, ids[1]);
  await expect(first).toHaveText(new RegExp(`^Show ${worded - 1} items? in the library`));
});

test("Clear conditions clears the chips; Escape changes nothing", async ({ page }) => {
  await open(page, "palette");
  // Backspace at the start removes the last chip, in the palette only.
  await paletteInput(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 0));
  await paletteInput(page).press("Backspace");
  await expect(palette(page).getByRole("button", { name: "Remove Images" })).toHaveCount(0);
  await expect(palette(page).getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await paletteInput(page).fill("other words");
  await paletteInput(page).press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(toolbar(page)).toHaveValue("");
  await expect(page.getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Remove Images" })).toHaveCount(1);

  await page.keyboard.press("Meta+k");
  await expect(palette(page).getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await paletteInput(page).fill("render");
  await palette(page).getByRole("option", { name: "Clear Conditions" }).click();
  await expect(palette(page)).toHaveCount(0);
  await expect(toolbar(page)).toHaveValue("render");
  await expect(page.getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Images" })).toHaveCount(0);
  await page.keyboard.press("Meta+k");
  await expect(palette(page).getByRole("option", { name: "Clear Conditions" })).toHaveCount(0);
});

/** Every picture reads "beacon", so a search for it finds each one by its picture's text alone. */
async function allRead(page: Page, word: string): Promise<void> {
  await page.evaluate((w) => {
    const m = window.__searchPaletteMock;
    if (m) m.library.analysis.searchText = () => `${w} on the quay`;
  }, word);
}
const boxes = (page: Page) =>
  page
    .locator(".sq-grid-card")
    .evaluateAll((cards) => cards.map((c) => JSON.stringify(c.getBoundingClientRect())));

test("nothing is asked before the new result has arrived, and no card moves when a caption comes", async ({
  page,
}) => {
  await open(page, "picture-text");
  await expect(captioned(page)).toHaveCount(1);
  await page.evaluate(() => window.__searchPaletteMock?.hold("items.query"));
  const before = await matchCalls(page);
  await toolbar(page).fill("quay");
  // Guard: no match is asked while the query is held; only its absence can be checked.
  await page.waitForTimeout(400);
  expect(await matchCalls(page)).toBe(before);
  await page.evaluate(() => window.__searchPaletteMock?.hold("items.matches"));
  await page.evaluate(() => window.__searchPaletteMock?.release("items.query"));
  await expect.poll(() => matchCalls(page)).toBeGreaterThan(before);
  await expect(page.locator(".sq-grid-card")).toHaveCount(1);
  await cardsAtRest(page);
  const at = await boxes(page);
  await page.evaluate(() => window.__searchPaletteMock?.release("items.matches"));
  await expect(captioned(page)).toHaveCount(1);
  expect(await boxes(page)).toEqual(at);
});

test("cards that scroll into view are asked about then, and only those", async ({ page }) => {
  await open(page, "picture-text");
  await allRead(page, "beacon");
  await toolbar(page).fill("beacon");
  await expect
    .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller?.total))
    .toBeGreaterThan(40);
  await expect.poll(() => captioned(page).count()).toBeGreaterThan(0);
  const mounted = await page.locator(".sq-grid-card").count();
  expect(mounted).toBeLessThan(40);
  const asked = await matchCalls(page);
  await page.locator(".sq-grid-card").last().scrollIntoViewIfNeeded();
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 20_000);
  await expect.poll(() => matchCalls(page)).toBeGreaterThan(asked);
  await expect(page.getByRole("option", { name: /./ }).last()).toHaveAttribute(
    "aria-description",
    /^Text in the picture: “beacon on the quay”$/,
  );
});

async function holdReturn(page: Page, control: Locator): Promise<void> {
  await control.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
}

test("the first row and Clear conditions act once on a double click and on a held Return", async ({
  page,
}) => {
  const selected = page.locator(".sq-grid-card[aria-selected='true']");
  await open(page, "palette");
  await palette(page).getByRole("option").first().dblclick();
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await expect(selected).toHaveCount(0);

  await page.keyboard.press("Meta+k");
  await palette(page).getByRole("option", { name: "Clear Conditions" }).dblclick();
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(0);
  await expect(selected).toHaveCount(0);

  await open(page, "palette");
  await holdReturn(page, paletteInput(page));
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await expect(selected).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("focus stays in the field when a chip is removed, and leaves the palette where it was", async ({
  page,
}) => {
  await open(page, "palette");
  await paletteInput(page).press("Escape");
  await toolbar(page).focus();
  await page.keyboard.press("Meta+k");
  await palette(page).getByRole("button", { name: "Tag: poster. Remove" }).click();
  await expect(palette(page).getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(0);
  await expect(paletteInput(page)).toBeFocused();
  await paletteInput(page).press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(toolbar(page)).toBeFocused();
});

/** What each chip of a search shows, in order: its mark's markup and its words. */
const drawn = (chips: Locator) =>
  chips.evaluateAll((els) =>
    els.map((el) => {
      const mark = el.querySelector(
        ".sq-icon, .sq-picture-mark, .sq-agent-mark, [class*='chip-thumb'], [class*='chip-swatch']",
      );
      const text = el.querySelector(".sq-shell-tag-token-text")?.textContent;
      return `${text}: ${mark?.outerHTML}`;
    }),
  );

test("every type of chip is the toolbar's own in the palette: its mark, its words, its place", async ({
  page,
}) => {
  await open(page, "palette-every-chip");
  const inToolbar = await drawn(page.locator(".sq-search .sq-tag:not(.sq-shell-search-chip-more)"));
  const inPalette = await drawn(palette(page).locator(".sq-shell-search-chip"));
  expect(inPalette).toEqual(inToolbar);
  expect(inPalette.map((c) => c.split(":")[0])).toEqual([
    "Like Harbor at dusk",
    "poster",
    expect.any(String),
    // The app's name is its own: isolated, so its letters cannot reorder the chip's words.
    `From ${String.fromCharCode(0x2068)}Claude Desktop${String.fromCharCode(0x2069)}`,
    "Images",
    "This year",
    "Orange",
    "Untagged",
  ]);
  // No two types share a mark.
  expect(new Set(inPalette.map((c) => c.slice(c.indexOf(":")))).size).toBe(8);
});

test("a Like search carried over offers its pictures and never a count of the library", async ({
  page,
}) => {
  const counts = palette(page).getByRole("option", { name: /^Show [\d,]+ items?/ });
  await open(page, "palette-like");
  const first = palette(page).getByRole("option").first();
  await expect(first).toHaveText(/^Show similar items in the library/);
  await expect(counts).toHaveCount(0);
  const shown = () => page.evaluate(() => window.__squurlShell?.grid?.controller?.total ?? -1);
  const nearest = await shown();
  // Narrowed by another chip it still has no count, and the row runs the whole search.
  await paletteInput(page).fill("kind:image");
  await paletteInput(page).press("Enter");
  await expect(palette(page).getByRole("button", { name: "Remove Images" })).toHaveCount(1);
  await expect(first).toHaveText(/^Show similar items in the library/);
  await expect(counts).toHaveCount(0);
  await paletteInput(page).press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.locator(".sq-search .sq-shell-search-chip-thumb")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Images" })).toHaveCount(1);
  await expect.poll(shown).toBeLessThanOrEqual(nearest);
  // Without the Like chip the count is the search's own again.
  await page.keyboard.press("Meta+k");
  await palette(page)
    .getByRole("button", { name: /^Like .*\. Remove$/ })
    .click();
  await expect(counts).toHaveCount(1);
});
