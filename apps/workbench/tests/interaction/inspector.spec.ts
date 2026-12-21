import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// The Inspector, complete (round 10) in WebKit and Chromium: tags and collections edited in
// place, the note, the wrapping title and the one scroll. Every edit shows once the core has it
// and is undone with Cmd+Z like the same edit made elsewhere.

const panel = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const chips = (page: Page, section: string) =>
  panel(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: section }) });
const chipTexts = (page: Page, section: string) =>
  chips(page, section).locator(".sq-tag").allInnerTexts();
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
  const tags = chips(page, "Tags");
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
  const tags = chips(page, "Tags");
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

test("Backspace in an empty tag field removes the last tag only", async ({ page }) => {
  const tags = chips(page, "Tags");
  await tags.getByRole("button", { name: "Add a tag" }).click();
  const field = tags.getByRole("combobox", { name: "Add a tag" });
  await field.press("Backspace");
  await expect.poll(() => chipTexts(page, "Tags")).toEqual(["blue", "poster"]);
  await expect(field).toBeFocused();
  await field.press("Escape");
  await undo(page);
  await expect.poll(() => chipTexts(page, "Tags")).toEqual(["blue", "poster", "type"]);
});

test("focus goes to the next chip, else the one before, else the + button", async ({ page }) => {
  const tags = chips(page, "Tags");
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
  // The only chip: the + button.
  await page.keyboard.press("Enter");
  await expect.poll(() => chipTexts(page, "Tags")).toEqual([]);
  await expect(button("Add a tag")).toBeFocused();
});

test("a collection is added and taken out from the list, and by ×; Cmd+Z undoes", async ({
  page,
}) => {
  const cols = chips(page, "Collections");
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

test("New collection… names one for the item", async ({ page }) => {
  await chips(page, "Collections").getByRole("button", { name: "Add to a Collection" }).click();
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
  await panel(page).getByRole("heading", { name: "Details" }).click();
  await expect(page.locator(".sq-toast", { hasText: "Could not save the note" })).toBeVisible();
  await expect(note).toHaveValue(/Kept\./);
  expect((await stored(page)).note).not.toContain("Kept.");
  // Saved once the core takes it again (leaving the field).
  await page.evaluate(() => {
    if (window.__inspectorMock) window.__inspectorMock.refuse = null;
  });
  await note.click();
  await panel(page).getByRole("heading", { name: "Details" }).click();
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
  const tags = chips(page, "Tags");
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
  const details = panel(page).getByRole("heading", { name: "Details" });
  // A slow save: the text stays while it is on its way, even when the record changes meanwhile.
  await mock(page, { hold: "items.update" });
  await note.click();
  await note.press("ControlOrMeta+End");
  await note.pressSequentially(" Slow.");
  await details.click();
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
  await note.press("ControlOrMeta+End");
  await note.pressSequentially(" Unsaved.");
  await details.click();
  await expect(page.locator(".sq-toast", { hasText: "Could not save the note" })).toBeVisible();
  await expect(note).toHaveValue(/Unsaved\.$/);
  await mock(page, { refuse: null });
  await page.keyboard.press("j");
  await expect(title).not.toHaveValue("Harbor Festival poster");
  // The next item is a note: its words are its page's field, not the Inspector's (lane IN1).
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
  await panel(page).getByRole("heading", { name: "Details" }).click();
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
  const details = panel(page).getByRole("heading", { name: "Details" });
  await title.click();
  await title.press("ControlOrMeta+a");
  await title.pressSequentially("Harbor poster");
  await details.click();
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
  const details = panel(page).getByRole("heading", { name: "Details" });
  const before = (await stored(page)).title;
  await title.click();
  await details.click();
  await expect(title).not.toBeFocused();
  expect((await stored(page)).title).toBe(before);
  await title.click();
  await title.fill("t".repeat(600));
  await expect(title).toHaveValue("t".repeat(500));
  await details.click();
  await expect.poll(async () => (await stored(page)).title).toBe("t".repeat(500));
});

test("the panel scrolls as one, the title row stays and takes a hairline", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 520 });
  const head = panel(page).locator(".sq-shell-inspector-head");
  const body = panel(page).locator(".sq-shell-inspector-body");
  await expect(head).toHaveCSS("border-bottom-color", "rgba(0, 0, 0, 0)");
  const top = await head.boundingBox();
  await body.hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(head).not.toHaveCSS("border-bottom-color", "rgba(0, 0, 0, 0)");
  expect((await head.boundingBox())?.y).toBe(top?.y);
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

test("a long note, sixty tags and ten collections in a 600 px window: nothing is cut off", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await openStory(page, "app-inspector--long-values");
  await expect(panel(page)).toBeVisible();
  // Six more collections from elsewhere: ten in all.
  await page.evaluate(async () => {
    const hooks = window.__inspectorMock;
    if (!hooks?.id) return;
    for (let i = 1; i <= 6; i++) {
      const c = await hooks.other.call("collections.create", { name: `Board ${i}` });
      await hooks.other.call("collections.addItems", { id: c.collection.id, itemIds: [hooks.id] });
    }
  });
  await expect.poll(async () => (await chipTexts(page, "Collections")).length).toBe(10);
  expect((await chipTexts(page, "Tags")).length).toBeGreaterThanOrEqual(20);
  const head = panel(page).locator(".sq-shell-inspector-head");
  const body = panel(page).locator(".sq-shell-inspector-body");
  await body.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(head).not.toHaveCSS("border-bottom-color", "rgba(0, 0, 0, 0)");
  // The panel fits the window, and the last row of Details shows whole inside the scroll.
  const fit = await panel(page).evaluate((aside) => {
    const b = aside.querySelector(".sq-shell-inspector-body")?.getBoundingClientRect();
    const last = [...aside.querySelectorAll("dd")].at(-1)?.getBoundingClientRect();
    const a = aside.getBoundingClientRect();
    return {
      inWindow: a.bottom <= window.innerHeight,
      lastShown: !!b && !!last && last.top >= b.top && last.bottom <= b.bottom + 0.5,
    };
  });
  expect(fit).toEqual({ inWindow: true, lastShown: true });
  // Every chip is in the scroll: none hidden behind "+N more".
  await expect(panel(page).getByText(/\+\d+ more/)).toHaveCount(0);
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
    "Close",
    "Notes on poster type",
    "Remove the tag blue",
    "Remove the tag poster",
    "Remove the tag type",
    "Add a tag",
    "Remove from Posters",
    "Remove from Swiss",
    "Add to a Collection",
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
      const head = aside.querySelector<HTMLElement>(".sq-shell-inspector-head");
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
          ".sq-tag, dd, .sq-shell-link, .sq-shell-inspector-text",
        ),
      ].map((el) => el.textContent ?? "");
      const box = aside.getBoundingClientRect();
      return {
        injected: aside.querySelectorAll("b, img, script, iframe").length,
        scriptLinks: [...aside.querySelectorAll("a")].filter((a) => !/^https?:/.test(a.href))
          .length,
        dirty: shown.filter((t) => bad.test(t)),
        wideBody: body ? body.scrollWidth - body.clientWidth : -1,
        wideHead: head ? head.scrollWidth - head.clientWidth : -1,
        bodyHeight: body?.clientHeight ?? 0,
        outside: [...aside.querySelectorAll<HTMLElement>("section, dl, .sq-tag")]
          .filter((el) => el.getBoundingClientRect().right > box.right + 0.5)
          .map((el) => `${el.className}: ${(el.textContent ?? "").slice(0, 40)}`),
      };
    });
    expect(report).toEqual({
      injected: 0,
      scriptLinks: 0,
      dirty: [],
      wideBody: 0,
      wideHead: 0,
      bodyHeight: expect.any(Number),
      outside: [],
    });
    // A 5,000-character title never takes the whole panel: the sections stay reachable.
    expect(report.bodyHeight).toBeGreaterThan(150);
  });
}
