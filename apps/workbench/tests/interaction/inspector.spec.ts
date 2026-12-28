import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { hold } from "../helpers/press.ts";
import { openStory } from "../helpers/story.ts";

// The Inspector's label in WebKit and Chromium: tags and collections edited in place, the note, the
// wrapping title, the one scroll and what folds. Every edit shows once the core has it and is
// undone with Cmd+Z like the same edit made elsewhere.

const panel = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
/** The one row of chips holds both: the collections first, then the tags. */
const chipTexts = (page: Page, kind: "Tags" | "Collections") =>
  panel(page)
    .locator(
      `.sq-shell-chip${kind === "Tags" ? ":not(.sq-shell-chip-collection)" : ".sq-shell-chip-collection"}`,
    )
    .allInnerTexts();
/** The label has set itself, line by line, beside the opened picture: its places are final. */
const labelSet = (page: Page) =>
  expect(page.locator(".sq-shell-inspector[data-setting]")).toHaveCount(0);
/** Leaves a field as a press on the label's own ground does. */
const leave = (page: Page) => panel(page).getByRole("region", { name: "Details" }).click();
const stored = (page: Page) =>
  page.evaluate(() => {
    const hooks = window.__inspectorMock;
    const item = hooks?.id ? hooks.library.tables.item.get(hooks.id) : undefined;
    return { title: item?.title, note: item?.note };
  });

const undo = async (page: Page) => {
  await page.locator("body").evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press("ControlOrMeta+z");
};

test.beforeEach(async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  await expect(panel(page)).toBeVisible();
});

test("a tag is added by typing, by picking, and made new; Cmd+Z undoes", async ({ page }) => {
  const tags = panel(page);
  await tags.getByRole("button", { name: "Add a tag" }).click();
  const field = tags.getByRole("combobox", { name: "Add a tag" });
  await expect(field).toBeFocused();
  // Typing lists matching tags with their counts, leaving out those on the item.
  await field.pressSequentially("pos");
  const list = page.getByRole("listbox", { name: "Tags" });
  await expect(list.getByRole("option")).toHaveText([
    "positive space2",
    "post-war7",
    "postcard3",
    "New tag “pos”",
    "Manage Tags…",
  ]);
  await expect(list.getByRole("option", { name: /^poster/ })).toHaveCount(0);
  // Return takes the highlighted one.
  await field.press("Enter");
  await expect.poll(() => chipTexts(page, "Tags")).toContain("positive space");
  // Picking with the pointer; the field keeps focus.
  await field.pressSequentially("war");
  await list.getByRole("option", { name: /post-war/ }).click();
  await expect.poll(() => chipTexts(page, "Tags")).toContain("post-war");
  await expect(field).toBeFocused();
  // A new tag.
  await field.pressSequentially("harbor");
  // ArrowDown reaches "Manage Tags…", last (R16-2); ArrowUp comes back to the new tag.
  await field.press("ArrowDown");
  await expect(list.getByRole("option", { name: "Manage Tags…" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await field.press("ArrowUp");
  await expect(list.getByRole("option", { name: "New tag “harbor”" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await field.press("Enter");
  await expect.poll(() => chipTexts(page, "Tags")).toContain("harbor");
  await field.press("Escape");
  await expect(tags.getByRole("button", { name: "Add a tag" })).toBeFocused();
  // The focused view stays open; Cmd+Z undoes the newest first.
  await expect(panel(page)).toBeVisible();
  await undo(page);
  await expect.poll(() => chipTexts(page, "Tags")).not.toContain("harbor");
  await undo(page);
  await expect.poll(() => chipTexts(page, "Tags")).not.toContain("post-war");
});

test("a tag is removed by its ×, once on a double click; Cmd+Z puts it back", async ({ page }) => {
  const tags = panel(page);
  const remove = tags.getByRole("button", { name: "Remove the tag type" });
  // The × shows on keyboard focus (and on hover), and a double click sends one command.
  await remove.focus();
  await expect(remove).toHaveCSS("opacity", "1");
  // Held by a slow core, a double click and a Return more still send one command.
  await mock(page, { hold: "tags.remove" });
  await remove.dblclick();
  await page.keyboard.press("Enter");
  expect(await chipTexts(page, "Tags")).toEqual(["blue", "poster", "type"]);
  await mock(page, { release: true });
  await expect.poll(() => chipTexts(page, "Tags")).toEqual(["blue", "poster"]);
  expect(
    await page.evaluate(
      () => window.__inspectorMock?.calls.filter((c) => c === "tags.remove").length,
    ),
  ).toBe(1);
  await undo(page);
  await expect.poll(() => chipTexts(page, "Tags")).toEqual(["blue", "poster", "type"]);
});

test("a held Return on a × removes one tag, not those the focus goes on to", async ({ page }) => {
  await panel(page).getByRole("button", { name: "Remove the tag blue" }).focus();
  await hold(page, "Enter");
  await expect.poll(() => chipTexts(page, "Tags")).toEqual(["poster", "type"]);
  await expect(panel(page).getByRole("button", { name: "Remove the tag poster" })).toBeFocused();
});

test("Backspace in an empty tag field removes the last tag only", async ({ page }) => {
  const tags = panel(page);
  await tags.getByRole("button", { name: "Add a tag" }).click();
  const field = tags.getByRole("combobox", { name: "Add a tag" });
  await field.press("Backspace");
  await expect.poll(() => chipTexts(page, "Tags")).toEqual(["blue", "poster"]);
  await expect(field).toBeFocused();
  await field.press("Escape");
  await undo(page);
  await expect.poll(() => chipTexts(page, "Tags")).toEqual(["blue", "poster", "type"]);
});

test("focus goes to the next chip, else the one before, else the offer of a tag", async ({
  page,
}) => {
  const tags = panel(page);
  const button = (name: string) => tags.getByRole("button", { name });
  // The middle chip by keyboard: the next one takes focus.
  await button("Remove the tag poster").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => chipTexts(page, "Tags")).toEqual(["blue", "type"]);
  await expect(button("Remove the tag type")).toBeFocused();
  // The last chip by pointer: the one before.
  await button("Remove the tag type").click();
  await expect.poll(() => chipTexts(page, "Tags")).toEqual(["blue"]);
  await expect(button("Remove the tag blue")).toBeFocused();
  // The last tag: the collection before it, and with no chip left the offer of a tag.
  await page.keyboard.press("Enter");
  await expect.poll(() => chipTexts(page, "Tags")).toEqual([]);
  await expect(button("Remove from Swiss")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button("Remove from Posters")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => chipTexts(page, "Collections")).toEqual([]);
  await expect(button("Add a tag")).toBeFocused();
});

test("a collection is added and taken out from the list, and by ×; Cmd+Z undoes", async ({
  page,
}) => {
  const cols = panel(page);
  const add = cols.getByRole("button", { name: "Add to a Collection" });
  await add.click();
  const find = page.getByRole("combobox", { name: "Find a collection" });
  await expect(find).toBeFocused();
  const list = page.getByRole("listbox", { name: "Collections" });
  await expect(list.getByRole("option", { name: "Swiss" })).toHaveAttribute("aria-checked", "true");
  await find.pressSequentially("inter");
  await expect(list.getByRole("option")).toHaveText(["Interiors", "New Collection…"]);
  await find.press("Enter");
  await expect.poll(() => chipTexts(page, "Collections")).toContain("Interiors");
  await expect(add).toBeFocused();
  // Choosing a ticked one again takes the item out.
  await add.click();
  await list.getByRole("option", { name: "Swiss" }).click();
  await expect.poll(() => chipTexts(page, "Collections")).not.toContain("Swiss");
  // × removes too (it shows when the pointer is over the chip).
  await cols.locator(".sq-tag", { hasText: "Posters" }).hover();
  await cols.getByRole("button", { name: "Remove from Posters" }).click();
  await expect.poll(() => chipTexts(page, "Collections")).toEqual(["Interiors"]);
  await undo(page);
  await expect.poll(() => chipTexts(page, "Collections")).toContain("Posters");
  await undo(page);
  await expect.poll(() => chipTexts(page, "Collections")).toContain("Swiss");
  await undo(page);
  await expect.poll(() => chipTexts(page, "Collections")).not.toContain("Interiors");
});

test("a collection stands with its picture's mark, in its chip and in the list", async ({
  page,
}) => {
  // The story's host serves no pictures: the color of the item both hold stands in for it.
  const blue = "rgb(46, 63, 168)";
  const marks = panel(page).locator(".sq-shell-chip-collection .sq-picture-mark");
  await expect(marks).toHaveCount(2);
  for (const mark of await marks.all()) await expect(mark).toHaveCSS("background-color", blue);
  await panel(page).getByRole("button", { name: "Add to a Collection" }).click();
  const list = page.getByRole("listbox", { name: "Collections" });
  const mark = (name: string) => list.getByRole("option", { name }).locator(".sq-picture-mark");
  await expect(mark("Posters")).toHaveCSS("background-color", blue);
  // One that holds nothing has a plain tile.
  await expect(mark("Motion")).toHaveCount(1);
  await expect(mark("Motion")).not.toHaveAttribute("style");
});

test("New collection… names one for the item", async ({ page }) => {
  await panel(page).getByRole("button", { name: "Add to a Collection" }).click();
  await page.getByRole("option", { name: "New Collection…" }).click();
  const name = page.getByRole("dialog").getByRole("textbox");
  await name.fill("Harbor");
  await name.press("Enter");
  await expect.poll(() => chipTexts(page, "Collections")).toContain("Harbor");
});

test("a note is written, saved, canceled, refused and undone", async ({ page }) => {
  const note = panel(page).getByRole("textbox", { name: "Note" });
  const before = await note.evaluate((el) => el.getBoundingClientRect().height);
  // Saved with Cmd+Return; the field grows with its text.
  await note.click();
  await note.press("ControlOrMeta+End");
  await note.pressSequentially(" Line two.");
  await note.press("Enter");
  await note.pressSequentially("Line three.");
  expect(await note.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(before);
  await note.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await stored(page)).note).toContain("Line two.\nLine three.");
  // Escape puts back the text it opened with.
  await note.click();
  await note.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(el.value.length, el.value.length),
  );
  await note.pressSequentially(" Not kept.");
  await note.press("Escape");
  await expect(note).not.toHaveValue(/Not kept/);
  await expect(panel(page)).toBeVisible();
  // A refused save keeps the text and says so.
  await page.evaluate(() => {
    if (window.__inspectorMock) window.__inspectorMock.refuse = "items.update";
  });
  await note.click();
  await note.pressSequentially(" Kept.");
  await leave(page);
  await expect(page.locator(".sq-toast", { hasText: "Could not save the note" })).toBeVisible();
  await expect(note).toHaveValue(/Kept\./);
  expect((await stored(page)).note).not.toContain("Kept.");
  // Saved once the core takes it again (leaving the field).
  await page.evaluate(() => {
    if (window.__inspectorMock) window.__inspectorMock.refuse = null;
  });
  await note.click();
  await leave(page);
  await expect.poll(async () => (await stored(page)).note).toContain("Kept.");
  await undo(page);
  await expect.poll(async () => (await stored(page)).note).not.toContain("Kept.");
  await expect(note).not.toHaveValue(/Kept\./);
});

const mock = (page: Page, set: { refuse?: string | null; hold?: string | null; release?: true }) =>
  page.evaluate((o) => {
    const hooks = window.__inspectorMock;
    if (!hooks) return;
    if (o.refuse !== undefined) hooks.refuse = o.refuse;
    if (o.hold !== undefined) hooks.hold = o.hold;
    if (o.release) hooks.release();
  }, set);

test("a tag shows only once the core has it; a refused edit keeps the old value and says so", async ({
  page,
}) => {
  const tags = panel(page);
  await tags.getByRole("button", { name: "Add a tag" }).click();
  const field = tags.getByRole("combobox", { name: "Add a tag" });
  // A slow core: nothing is shown until it answers.
  await mock(page, { hold: "tags.add" });
  await field.pressSequentially("early");
  await field.press("Enter");
  // Guard: nothing is shown while the core holds its answer; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await chipTexts(page, "Tags")).toEqual(["blue", "poster", "type"]);
  await mock(page, { release: true });
  await expect.poll(() => chipTexts(page, "Tags")).toContain("early");
  // Refused: the chips stay as they were, and the toast says why, as the selection bar's does.
  await mock(page, { refuse: "tags.add" });
  await field.pressSequentially("nope");
  await field.press("Enter");
  await expect(
    page.locator(".sq-toast", { hasText: "Could not change 1 item: The library is busy" }),
  ).toBeVisible();
  expect(await chipTexts(page, "Tags")).not.toContain("nope");
  await mock(page, { refuse: "tags.remove" });
  const remove = tags.getByRole("button", { name: "Remove the tag poster" });
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.locator(".sq-toast", { hasText: "Could not remove the tag “poster”" }),
  ).toBeVisible();
  expect(await chipTexts(page, "Tags")).toContain("poster");
  await expect(remove).toBeFocused();
  await mock(page, { refuse: null });
});

test("a slow save keeps the text; another item never takes a draft", async ({ page }) => {
  const note = panel(page).getByRole("textbox", { name: "Note" });
  const title = panel(page).getByRole("textbox", { name: "Title" });
  // A slow save: the text stays while it is on its way, even when the record changes meanwhile.
  await mock(page, { hold: "items.update" });
  await note.click();
  await note.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(el.value.length, el.value.length),
  );
  await note.pressSequentially(" Slow.");
  await leave(page);
  await page.evaluate(async () => {
    const hooks = window.__inspectorMock;
    if (!hooks?.id) return;
    await hooks.other.call("tags.add", { name: "agent", itemIds: [hooks.id] });
    await hooks.other.call("items.update", { id: hooks.id, note: "Written elsewhere." });
  });
  await expect.poll(() => chipTexts(page, "Tags")).toContain("agent");
  await expect.poll(async () => (await stored(page)).note).toBe("Written elsewhere.");
  await expect(note).toHaveValue(/Slow\.$/);
  await mock(page, { release: true });
  await expect.poll(async () => (await stored(page)).note).toContain("Slow.");
  await expect(note).toHaveValue(/Slow\.$/);
  // A refused save keeps its text in the field, but never on the next item.
  await mock(page, { refuse: "items.update" });
  await note.click();
  await note.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(el.value.length, el.value.length),
  );
  await note.pressSequentially(" Unsaved.");
  await leave(page);
  await expect(page.locator(".sq-toast", { hasText: "Could not save the note" })).toBeVisible();
  await expect(note).toHaveValue(/Unsaved\.$/);
  await mock(page, { refuse: null });
  await page.keyboard.press("j");
  // The next item is a note with no title: its words are its page's field, not the Inspector's
  // (lane IN1), which offers it a title in place of one.
  await expect(panel(page).getByRole("button", { name: "Add a Title" })).toBeVisible();
  await expect(title).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Note" })).not.toHaveValue(/Unsaved/);
});

test("text being written survives a change made elsewhere", async ({ page }) => {
  const elsewhere = (command: string, params: Record<string, unknown>) =>
    page.evaluate(
      async ([c, p]) => {
        const hooks = window.__inspectorMock;
        if (!hooks?.id) return;
        await hooks.other.call(
          c as never,
          {
            ...(p as object),
            ...(c === "tags.add" ? { itemIds: [hooks.id] } : { id: hooks.id }),
          } as never,
        );
      },
      [command, params] as const,
    );
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await note.click();
  await note.pressSequentially(" Mine.");
  // An agent tags the item meanwhile: the record is read again, the note keeps the text.
  await elsewhere("tags.add", { name: "agent" });
  await expect.poll(() => chipTexts(page, "Tags")).toContain("agent");
  await expect(note).toHaveValue(/Mine\.$/);
  await expect(note).toBeFocused();
  // Another window renames it while the title is being written: the person's text stays, and
  // leaving an untouched title never reverts the rename.
  const title = panel(page).getByRole("textbox", { name: "Title" });
  await title.click();
  await title.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(el.value.length, el.value.length),
  );
  await title.pressSequentially(" draft");
  await elsewhere("items.update", { title: "Renamed elsewhere" });
  await expect.poll(async () => (await stored(page)).title).toBe("Renamed elsewhere");
  await expect(title).toHaveValue("Harbor Festival poster draft");
  await title.press("Escape");
  await expect(title).toHaveValue("Renamed elsewhere");
  await title.click();
  await leave(page);
  expect((await stored(page)).title).toBe("Renamed elsewhere");
});

test("the title wraps, stays one line of text, and commits with Return", async ({ page }) => {
  const title = panel(page).getByRole("textbox", { name: "Title" });
  const one = await title.evaluate((el) => el.getBoundingClientRect().height);
  await title.click();
  await title.press("ControlOrMeta+a");
  await title.pressSequentially("Plakat für die Ausstellung „Form“, Zürich 1957 (reprint)");
  expect(await title.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(one);
  await title.press("Enter");
  await expect(title).not.toBeFocused();
  await expect
    .poll(async () => (await stored(page)).title)
    .toBe("Plakat für die Ausstellung „Form“, Zürich 1957 (reprint)");
  await expect(panel(page)).toBeVisible();
});

test("the title by the rename rule: leaving saves a change, Escape puts back, empty shows its name", async ({
  page,
}) => {
  const title = panel(page).getByRole("textbox", { name: "Title" });
  await title.click();
  await title.press("ControlOrMeta+a");
  await title.pressSequentially("Harbor poster");
  await leave(page);
  await expect(title).not.toBeFocused();
  await expect.poll(async () => (await stored(page)).title).toBe("Harbor poster");
  // Escape puts back the stored title and leaves the field.
  await title.click();
  await title.press("ControlOrMeta+a");
  await title.pressSequentially("Something else");
  await title.press("Escape");
  await expect(title).not.toBeFocused();
  await expect(title).toHaveValue("Harbor poster");
  expect((await stored(page)).title).toBe("Harbor poster");
  // Emptied, leaving saves no title and the field shows its placeholder.
  await title.click();
  await title.press("ControlOrMeta+a");
  await title.press("Backspace");
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await stored(page)).title ?? null).toBeNull();
  await expect(title).toHaveValue("");
  // With no title, the name it goes by everywhere: the page it came from (lane IN1).
  await expect(title).toHaveAttribute("placeholder", "Notes on poster type");
  await expect(title).toHaveAttribute("data-named", "");
});

test("the title stops at 500, and leaving it untouched keeps the stored title", async ({
  page,
}) => {
  const title = panel(page).getByRole("textbox", { name: "Title" });
  const before = (await stored(page)).title;
  await title.click();
  await leave(page);
  await expect(title).not.toBeFocused();
  expect((await stored(page)).title).toBe(before);
  await title.click();
  await title.fill("t".repeat(600));
  await expect(title).toHaveValue("t".repeat(500));
  await leave(page);
  await expect.poll(async () => (await stored(page)).title).toBe("t".repeat(500));
});

test("the label scrolls as one, Close stays, and it fades only where there is more", async ({
  page,
}) => {
  const body = panel(page).locator(".sq-shell-inspector-body");
  const fades = () =>
    body.evaluate((el) => [
      el.style.getPropertyValue("--sq-fade-above"),
      el.style.getPropertyValue("--sq-fade-below"),
    ]);
  // Room for all of it: nothing fades, and no card or rule is drawn.
  await expect.poll(fades).toEqual(["0px", "0px"]);
  await expect(body).not.toHaveAttribute("data-fades");
  await expect(panel(page)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(panel(page).locator(".sq-inspector-glass")).toBeHidden();
  await page.setViewportSize({ width: 1200, height: 380 });
  const close = page.locator(".sq-focus-corner").getByRole("button", { name: "Close" });
  const at = await close.boundingBox();
  await expect.poll(async () => (await fades())[0]).toBe("0px");
  await expect.poll(async () => Number.parseFloat((await fades())[1] ?? "")).toBeGreaterThan(0);
  await body.hover();
  await page.mouse.wheel(0, 900);
  await expect.poll(fades).toEqual(["28px", "0px"]);
  expect(await close.boundingBox()).toEqual(at);
  // Nothing inside a section scrolls.
  const inner = await panel(page)
    .locator("section *")
    .evaluateAll(
      (els) =>
        els.filter(
          (el) =>
            el.scrollHeight > el.clientHeight + 1 &&
            getComputedStyle(el).overflowY !== "visible" &&
            el.tagName !== "TEXTAREA",
        ).length,
    );
  expect(inner).toBe(0);
});

test("a long note and sixty tags fold; opened, every one is there and the facts are last", async ({
  page,
}) => {
  // Folded, the whole label is on screen at once in a window of 800. In another system's wider font
  // its chips and offers take a row more each.
  const height = process.platform === "darwin" ? 800 : 860;
  await page.setViewportSize({ width: 1280, height });
  await openStory(page, "app-inspector--long-values");
  const body = panel(page).locator(".sq-shell-inspector-body");
  const facts = panel(page).getByRole("region", { name: "Details" });
  await body.evaluate((el) => el.scrollTo(0, 0));
  await expect(facts).toBeInViewport({ ratio: 1 });
  expect(await chipTexts(page, "Tags")).toHaveLength(10);
  const more = panel(page).getByRole("button", { name: "Show All 60 Tags" });
  await expect(more).toHaveText("50 More");
  await more.focus();
  await page.keyboard.press("Enter");
  expect(await chipTexts(page, "Tags")).toHaveLength(60);
  // The same button, still focused, folds them again.
  const fewer = panel(page).getByRole("button", { name: "Show Fewer Tags" });
  await expect(fewer).toBeFocused();
  await fewer.click();
  expect(await chipTexts(page, "Tags")).toHaveLength(10);
  // The note opens to its whole text when it is edited, or when asked.
  const note = panel(page).getByRole("textbox", { name: "Note" });
  const box = panel(page).locator(".sq-inspector-note-box");
  await expect(box).toHaveAttribute("data-folded", "true");
  // Ten lines of the body type, and the field's own 6 px over the first. As laid out: WebKit's
  // boundingBox subtracts two positions, which at a part of a pixel comes to 205.99997.
  expect(await box.evaluate((el: HTMLElement) => el.offsetHeight)).toBe(206);
  await note.focus();
  await expect(box).not.toHaveAttribute("data-folded");
  expect((await box.boundingBox())?.height ?? 0).toBeGreaterThan(5000);
  await note.press("Escape");
  await panel(page).getByRole("button", { name: "Show Less" }).click();
  await expect(box).toHaveAttribute("data-folded", "true");
  // A tag added while they are folded shows where it lands.
  await panel(page).getByRole("button", { name: "Add a tag" }).click();
  await panel(page).getByRole("combobox", { name: "Add a tag" }).fill("zebra");
  await page.keyboard.press("Enter");
  await expect.poll(() => chipTexts(page, "Tags")).toContain("zebra");
  // Scrolled to its end, the last fact shows whole, clear of the window's foot.
  await body.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(facts).toBeInViewport({ ratio: 1 });
});

test("the offers turn into a field in their own place, and nothing else moves", async ({
  page,
}) => {
  const palette = panel(page).getByRole("region", { name: "Palette" });
  const row = panel(page).locator(".sq-inspector-offers");
  await labelSet(page);
  const before = [await row.boundingBox(), await palette.boundingBox()];
  for (const [offer, field] of [
    ["Add a tag", "Add a tag"],
    ["Add to a Collection", "Find a collection"],
  ] as const) {
    await panel(page).getByRole("button", { name: offer }).click();
    await expect(panel(page).getByRole("combobox", { name: field })).toBeFocused();
    expect([await row.boundingBox(), await palette.boundingBox()]).toEqual(before);
    // Escape gives the row back, with focus on the offer that was pressed.
    await page.keyboard.press("Escape");
    await expect(panel(page).getByRole("button", { name: offer })).toBeFocused();
    expect([await row.boundingBox(), await palette.boundingBox()]).toEqual(before);
  }
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("a chip keeps its width under the pointer, its × over the end of its name", async ({
  page,
}) => {
  await labelSet(page);
  const chip = panel(page).locator(".sq-shell-chip", { hasText: /^poster$/ });
  const before = await chip.boundingBox();
  await chip.hover();
  const remove = panel(page).getByRole("button", { name: "Remove the tag poster" });
  await expect(remove).toHaveCSS("opacity", "1");
  expect(await chip.boundingBox()).toEqual(before);
});

test("a first note is offered, written in its place, and an empty one leaves nothing behind", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit-bare");
  const offer = panel(page).getByRole("button", { name: "Add a note" });
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await expect(note).toHaveCount(0);
  await labelSet(page);
  const row = panel(page).locator(".sq-inspector-offers");
  const at = await row.boundingBox();
  await offer.click();
  await expect(note).toBeFocused();
  // Under the row that offered it, which stays where it was.
  expect(await row.boundingBox()).toEqual(at);
  expect((await note.boundingBox())?.y ?? 0).toBeGreaterThan((at?.y ?? 0) + 20);
  await expect(offer).toHaveCount(0);
  await note.pressSequentially("Not this");
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await expect(offer).toBeFocused();
  await page.keyboard.press("Enter");
  await note.pressSequentially("The red of the hill");
  await note.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await stored(page)).note).toBe("The red of the hill");
  await expect(note).toHaveValue("The red of the hill");
  // Emptied again, it goes and is offered again.
  await note.fill("");
  await leave(page);
  await expect.poll(async () => (await stored(page)).note ?? null).toBeNull();
  await expect(note).toHaveCount(0);
  await expect(offer).toBeVisible();
});

test("offers in two lines keep their room for what comes in their place", async ({ page }) => {
  await openStory(page, "app-inspector--edit-bare");
  const palette = panel(page).getByRole("region", { name: "Palette" });
  const row = panel(page).locator(".sq-inspector-offers");
  const offer = (name: string) => panel(page).getByRole("button", { name });
  await labelSet(page);
  // Wider letters than a Mac's, which are also a browser's elsewhere.
  await page.addStyleTag({ content: ".sq-inspector-offer { letter-spacing: 1px; }" });
  await expect.poll(async () => (await row.boundingBox())?.height).toBe(56);
  const places = async () => [await row.boundingBox(), await palette.boundingBox()];
  const before = await places();
  for (const [name, field] of [
    ["Add a tag", "Add a tag"],
    ["Add to a Collection", "Find a collection"],
  ] as const) {
    await offer(name).click();
    const box = panel(page).getByRole("combobox", { name: field });
    await expect(box).toBeFocused();
    expect(await places()).toEqual(before);
    // The field is where the first line was, and its list right under it.
    expect((await box.boundingBox())?.y).toBeLessThan((before[0]?.y ?? 0) + 28);
    await page.keyboard.press("Escape");
    await expect(offer(name)).toBeFocused();
    expect(await places()).toEqual(before);
  }
  await offer("Add a Detail").click();
  await expect(offer("Cancel")).toBeVisible();
  expect(await places()).toEqual(before);
  await offer("Cancel").click();
  await expect(offer("Add a Detail")).toBeVisible();
  expect(await places()).toEqual(before);
  // A note is written under them, and stays where it was written.
  await offer("Add a note").click();
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await expect(note).toBeFocused();
  expect(await row.boundingBox()).toEqual(before[0]);
  const at = await note.boundingBox();
  await note.pressSequentially("The red of the hill");
  await note.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await stored(page)).note).toBe("The red of the hill");
  expect((await note.boundingBox())?.y).toBe(at?.y);
});

test("every control has a name, and Tab reaches them in reading order", async ({
  page,
  browserName,
}) => {
  const tab = tabKey(browserName);
  const names: string[] = [];
  await panel(page).getByRole("textbox", { name: "Title" }).focus();
  for (let i = 0; i < 20; i++) {
    const name = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el?.closest("[aria-label='Inspector']")) return null;
      const labelled = el.getAttribute("aria-labelledby");
      return (
        el.getAttribute("aria-label") ||
        (labelled ? document.getElementById(labelled)?.textContent : null) ||
        el.textContent?.trim() ||
        `UNNAMED ${el.tagName}`
      );
    });
    if (name === null) break;
    names.push(name);
    await page.keyboard.press(tab);
  }
  expect(names).toEqual([
    "Title",
    "Notes on poster type",
    "Remove from Posters",
    "Remove from Swiss",
    "Remove the tag blue",
    "Remove the tag poster",
    "Remove the tag type",
    "Add to a Collection",
    "Add a Tag",
    "Add a Detail",
    "Add a Maker",
    "Note",
    "#2E3FA8",
    "#F05A28",
    "#EDE6D8",
    "#1F2A44",
    "#D9C7A3",
  ]);
});

for (const story of ["hostile", "hostile-file"]) {
  test(`hostile text (${story}) stays text, in its own direction, inside the panel`, async ({
    page,
  }) => {
    await openStory(page, `app-inspector--${story}`);
    await expect(panel(page)).toBeVisible();
    const report = await panel(page).evaluate((aside) => {
      const body = aside.querySelector<HTMLElement>(".sq-shell-inspector-body");
      // Control, invisible and direction characters: none may reach the screen.
      const badCode = (c: number) =>
        c < 0x20 ||
        c === 0x7f ||
        (c >= 0x200b && c <= 0x200f) ||
        (c >= 0x202a && c <= 0x202e) ||
        (c >= 0x2066 && c <= 0x2069);
      const bad = { test: (t: string) => [...t].some((ch) => badCode(ch.codePointAt(0) ?? 0)) };
      const shown = [
        ...aside.querySelectorAll<HTMLElement>(
          ".sq-tag, .sq-shell-details p, .sq-inspector-source",
        ),
      ].map((el) => el.textContent ?? "");
      const box = aside.getBoundingClientRect();
      return {
        // The app's own pictures aside: of what is similar, and in the marks of the collections.
        injected: aside.querySelectorAll(
          "b, img:not(.sq-inspector-near img, .sq-picture-mark img), script, iframe",
        ).length,
        scriptLinks: [...aside.querySelectorAll("a")].filter((a) => !/^https?:/.test(a.href))
          .length,
        dirty: shown.filter((t) => bad.test(t)),
        wideBody: body ? body.scrollWidth - body.clientWidth : -1,
        bodyHeight: body?.clientHeight ?? 0,
        outside: [...aside.querySelectorAll<HTMLElement>("section, .sq-shell-details p, .sq-tag")]
          .filter((el) => el.getBoundingClientRect().right > box.right + 0.5)
          .map((el) => `${el.className}: ${(el.textContent ?? "").slice(0, 40)}`),
      };
    });
    expect(report).toEqual({
      injected: 0,
      scriptLinks: 0,
      dirty: [],
      wideBody: 0,
      bodyHeight: expect.any(Number),
      outside: [],
    });
    // A 5,000-character title never takes the whole panel: the sections stay reachable.
    expect(report.bodyHeight).toBeGreaterThan(150);
  });
}
