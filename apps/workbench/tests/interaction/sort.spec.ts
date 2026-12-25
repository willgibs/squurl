import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { doubleClick } from "../helpers/press.ts";
import { openStory } from "../helpers/story.ts";

// Sorting the Inbox by keyboard, in WebKit and Chromium: every key of the table, what is on the
// screen after it, what the core was asked, and what a screen reader hears. A real key press is
// one press: `held` sends the repeats a held key sends.

test.use({ viewport: { width: 1200, height: 780 } });

const open = (page: Page, story = "playground") => openStory(page, `app-sort--${story}`);
const save = (page: Page) => page.locator(".sq-morph");
const sort = (page: Page) => page.getByRole("region", { name: "Sort Into Collections" });
const left = (page: Page) => page.locator(".sq-sort-left");
const last = (page: Page) => page.locator(".sq-sort-last-words");
const bar = (page: Page) => page.locator(".sq-sort-bar");
const field = (page: Page) => page.locator(".sq-sort-field input");
const rail = (page: Page) => page.getByRole("navigation", { name: "Add to" });
const row = (page: Page, name: string) => rail(page).getByRole("button", { name, exact: true });
const said = (page: Page) => page.locator("[data-announcer]");
const shows = (page: Page, title: string) =>
  expect(save(page)).toHaveAttribute("aria-label", title);
const filed = (page: Page, title: string) =>
  page.evaluate((t) => window.__sortMock?.collectionsOf(t), title);
/** The key by its place on the keyboard, as a layout that needs Shift for digits sends it. */
const at = (
  page: Page,
  code: string,
  key: string,
  over: { shiftKey?: boolean; repeat?: boolean } = {},
) =>
  page.evaluate(
    (init) =>
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
      ),
    { code, key, ...over },
  );

test("a number adds the save there and the next one is on the stage at once", async ({ page }) => {
  await open(page);
  await shows(page, "Vessels no. 10");
  await expect(left(page)).toHaveText("16 left");
  await page.keyboard.press("1");
  // In the same moment, before the core has answered or the picture has landed.
  await shows(page, "Vessels no. 11");
  await expect(left(page)).toHaveText("15 left");
  await expect(last(page)).toHaveText("Added to Posters");
  await expect(page.locator('.sq-shell-rail a[href="#inbox"]')).toContainText("15");
  await expect.poll(() => filed(page, "Vessels no. 10")).toEqual(["Posters"]);
  await expect(page.getByRole("status").filter({ hasText: "Added" })).toHaveCount(0);
});

test("Return takes the offer the bar names, and its row in the rail is marked", async ({
  page,
}) => {
  await open(page);
  await expect(bar(page).getByRole("button", { name: "Add to Vessels" })).toBeVisible();
  await expect(row(page, "Vessels")).toHaveAttribute("data-offered", "");
  await page.keyboard.press("Enter");
  await expect(last(page)).toHaveText("Added to Vessels");
  await expect.poll(() => filed(page, "Vessels no. 10")).toEqual(["Vessels"]);
});

test("twelve quick keys file twelve saves, each once, and Undo brings each back", async ({
  page,
}) => {
  await open(page);
  const order: string[] = [];
  for (let i = 0; i < 12; i++) {
    order.push((await save(page).getAttribute("aria-label")) ?? "");
    await page.keyboard.press(String((i % 9) + 1));
  }
  expect(new Set(order).size).toBe(12);
  await expect(left(page)).toHaveText("4 left");
  for (const title of order) expect(await filed(page, title)).toHaveLength(1);
  for (const title of order.toReversed()) {
    await page.keyboard.press("Meta+z");
    await shows(page, title);
  }
  await expect(left(page)).toHaveText("16 left");
  await expect(last(page)).toHaveCount(0);
  for (const title of order) await expect.poll(() => filed(page, title)).toEqual([]);
  // Nothing before Sort is undone from inside it.
  await page.keyboard.press("Meta+z");
  await shows(page, order[0] as string);
});

test("a double click on Undo takes back one step", async ({ page }) => {
  await open(page);
  await page.keyboard.press("1");
  await page.keyboard.press("1");
  await expect(left(page)).toHaveText("14 left");
  // The words of the step before come in the same place, with their own Undo.
  await doubleClick(page, page.getByRole("button", { name: "Undo" }));
  await expect(left(page)).toHaveText("15 left");
  await expect(last(page)).toHaveText("Added to Posters");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(left(page)).toHaveText("16 left");
});

test("a held key acts once", async ({ page }) => {
  await open(page);
  await at(page, "Digit1", "1");
  for (let i = 0; i < 5; i++) await at(page, "Digit1", "1", { repeat: true });
  await expect(left(page)).toHaveText("15 left");
  await at(page, "ArrowRight", "ArrowRight");
  const now = await save(page).getAttribute("aria-label");
  for (const key of ["ArrowRight", "Enter", "Backspace"])
    await at(page, key, key, { repeat: true });
  await expect(save(page)).toHaveAttribute("aria-label", now as string);
  await expect(left(page)).toHaveText("15 left");
});

test("Return with nothing offered opens the list, and does not run on through it", async ({
  page,
}) => {
  await open(page, "long-note");
  const list = page.getByRole("listbox", { name: "Collections" });
  await expect(bar(page).getByRole("button")).toHaveText(/^Choose a Collection/);
  // Held, and pressed twice at once.
  await page.keyboard.down("Enter");
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await expect(last(page)).toHaveCount(0);
  // Read, it takes the first of the list.
  await expect(async () => {
    await page.keyboard.press("Enter");
    await expect(last(page)).toHaveText("Added to Posters", { timeout: 100 });
  }).toPass();
});

test("a second Return pressed before the list was drawn does not run on through it", async ({
  page,
}) => {
  await open(page, "long-note");
  const list = page.getByRole("listbox", { name: "Collections" });
  await expect(bar(page).getByRole("button")).toHaveText(/^Choose a Collection/);
  // A busy Mac: the list is made, and its first frame comes much later than the next key.
  await page.evaluate(() => {
    const w = window as unknown as { __blocked?: boolean };
    new MutationObserver((_, all) => {
      if (!document.querySelector("[role='listbox'][aria-label='Collections']")) return;
      all.disconnect();
      w.__blocked = true;
      const from = performance.now();
      while (performance.now() - from < 900);
    }).observe(document.body, { childList: true, subtree: true });
  });
  // Pressed twice at once, both on their way before the first is answered.
  const { keyboard } = page;
  await Promise.all([
    keyboard.down("Enter"),
    keyboard.up("Enter"),
    keyboard.down("Enter"),
    keyboard.up("Enter"),
  ]);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __blocked?: boolean }).__blocked))
    .toBe(true);
  await page.waitForTimeout(300);
  await expect(list).toBeVisible();
  await expect(last(page)).toHaveCount(0);
});

test("digits go by their place, with and without Shift", async ({ page }) => {
  await open(page);
  // A French keyboard: the key of 2 gives é, and with Shift a 2.
  await at(page, "Digit2", "é");
  await expect(last(page)).toHaveText("Added to Vessels");
  await shows(page, "Vessels no. 11");
  await at(page, "Digit3", "3", { shiftKey: true });
  await expect(last(page)).toHaveText("Added to Pattern");
  await shows(page, "Vessels no. 11");
});

test("Shift and a number adds and stays; again takes out; Return goes on", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Shift+Digit3");
  await page.keyboard.press("Shift+Digit4");
  await shows(page, "Vessels no. 10");
  await expect(row(page, "Pattern")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, "Tilework")).toHaveAttribute("aria-pressed", "true");
  await expect(bar(page)).toContainText("Next");
  await expect(left(page)).toHaveText("15 left");
  await page.keyboard.press("Shift+Digit4");
  await expect(row(page, "Tilework")).toHaveAttribute("aria-pressed", "false");
  await expect(last(page)).toHaveText("Removed from Tilework");
  await expect.poll(() => filed(page, "Vessels no. 10")).toEqual(["Pattern"]);
  await page.keyboard.press("Enter");
  await shows(page, "Vessels no. 11");
  // It was added, so it was not passed over.
  await expect(left(page)).toHaveText("15 left");
});

test("arrows and J, K pass over and go back; what was passed stays in the Inbox", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.keyboard.press("ArrowRight");
  await shows(page, "Vessels no. 11");
  await page.keyboard.press("k");
  await shows(page, "Vessels no. 10");
  await page.keyboard.press("j");
  await page.keyboard.press("ArrowLeft");
  await shows(page, "Vessels no. 10");
  await expect(left(page)).toHaveText("16 left");
  expect(await filed(page, "Vessels no. 10")).toEqual([]);
});

test("Delete moves to the Trash and goes on; Undo brings it back", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Backspace");
  await expect(last(page)).toHaveText("Moved to Trash");
  await shows(page, "Vessels no. 11");
  const trashed = () =>
    page.evaluate(() => {
      const m = window.__sortMock;
      return m?.library.tables.item.get(m.id("Vessels no. 10"))?.trashedAt !== undefined;
    });
  await expect.poll(trashed).toBe(true);
  await page.getByRole("button", { name: "Undo" }).click();
  await shows(page, "Vessels no. 10");
  await expect.poll(trashed).toBe(false);
});

test("C finds a collection by typing, and typing is never a command", async ({ page }) => {
  await open(page);
  await page.keyboard.press("c");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");
  const list = page.getByRole("listbox", { name: "Collections" });
  await expect(page.locator(".sq-sort-list .sq-menu-group-label")).toHaveText([
    "Similar items are in",
    "Others",
  ]);
  await expect(list.getByRole("option").first()).toHaveText("Vessels");
  // J, K, C, digits and Backspace are letters here.
  await page.keyboard.type("jack 5");
  await expect(list.getByRole("option")).toHaveText(["New Collection “jack 5”"]);
  for (let i = 0; i < 6; i++) await page.keyboard.press("Backspace");
  await shows(page, "Vessels no. 10");
  await expect(left(page)).toHaveText("16 left");
  // A word that begins with it comes before a name that only holds it (Buildings).
  await page.keyboard.type("di");
  await expect(list.getByRole("option").first()).toHaveText("Maps and Diagrams");
  for (let i = 0; i < 2; i++) await page.keyboard.press("Backspace");
  await page.keyboard.type("sig");
  await expect(list.getByRole("option").first()).toHaveText("Signage");
  await page.keyboard.press("Enter");
  await expect(last(page)).toHaveText("Added to Signage");
  await expect(field(page)).toHaveCount(0);
  // The keys are the next save's again.
  await page.keyboard.press("2");
  await expect(last(page)).toHaveText("Added to Vessels");
});

test("in the list Shift-Return adds and stays, and Escape closes the list before Sort", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("c");
  await page.keyboard.type("maps");
  await page.keyboard.press("Shift+Enter");
  await expect(last(page)).toHaveText("Added to Maps and Diagrams");
  await shows(page, "Vessels no. 10");
  await page.keyboard.press("c");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveCount(0);
  await expect(sort(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sort(page)).toHaveCount(0);
});

test("a new collection is made for the save, and one Undo takes both back", async ({ page }) => {
  await open(page);
  await page.keyboard.press("c");
  await page.keyboard.type("Glass");
  await page.keyboard.press("Enter");
  await expect(last(page)).toHaveText("Added to Glass");
  await shows(page, "Vessels no. 11");
  await expect(row(page, "Glass")).toBeVisible();
  await page.keyboard.press("Meta+z");
  await shows(page, "Vessels no. 10");
  await expect(row(page, "Glass")).toHaveCount(0);
  await expect.poll(() => filed(page, "Vessels no. 10")).toEqual([]);
});

test("with no collection the bar asks for the first one's name, and has the keyboard", async ({
  page,
}) => {
  await open(page, "no-collections");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("Posters");
  await page.keyboard.press("Enter");
  await expect(last(page)).toHaveText("Added to Posters");
  await expect(row(page, "Posters")).toBeVisible();
  // Keys work from the second save on.
  const next = (await save(page).getAttribute("aria-label")) ?? "";
  await page.keyboard.press("1");
  await expect(left(page)).toHaveText("1 left");
  await expect.poll(() => filed(page, next)).toEqual(["Posters"]);
});

test("Escape leaves the first name's field, and then the keys are the save's", async ({ page }) => {
  await open(page, "no-collections");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowRight");
  await expect(save(page)).not.toHaveAttribute("aria-label", "Posters no. 10");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
});

test("the end shows what was passed over, and Sort the Rest brings it again", async ({ page }) => {
  await open(page, "three");
  await page.keyboard.press("j");
  await page.keyboard.press("1");
  await page.keyboard.press("j");
  await expect(page.getByRole("heading", { name: "2 items are still in the Inbox" })).toBeVisible();
  await expect(page.locator(".sq-sort-card")).toHaveCount(2);
  await expect(page.getByRole("navigation", { name: "Collections" })).toBeVisible();
  // Going back works from here too.
  await page.keyboard.press("k");
  await expect(save(page)).toHaveAttribute("aria-label", /no\. 10/);
  await page.keyboard.press("j");
  await page.getByRole("button", { name: "Sort the Rest" }).click();
  await shows(page, "Posters no. 10");
  await page.keyboard.press("1");
  await page.keyboard.press("2");
  await expect(sort(page).getByRole("heading", { name: "The Inbox is empty" })).toBeVisible();
  await expect(said(page)).toContainText("The Inbox is empty.");
  await page.keyboard.press("Meta+z");
  await expect(left(page)).toHaveText("1 left");
});

test("Escape, Space and Done go back to the Inbox, on the save that was shown", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("1");
  await shows(page, "Vessels no. 11");
  await page.keyboard.press(" ");
  await expect(sort(page)).toHaveCount(0);
  await expect(page.locator(".sq-morph")).toBeHidden();
  await expect(page.locator(".sq-grid")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-grid")))
    .toBe(true);
  // What was done in Sort is undone from the grid as any change is.
  await page.keyboard.press("Meta+z");
  await expect.poll(() => filed(page, "Vessels no. 10")).toEqual([]);
  await page.keyboard.press("Meta+Shift+i");
  await expect(sort(page)).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(sort(page)).toHaveCount(0);
});

test("opens from the Inbox's line, and going elsewhere ends it", async ({ page }) => {
  await open(page, "closed");
  await page.getByRole("button", { name: "Sort Into Collections" }).click();
  await shows(page, "Vessels no. 10");
  await expect(save(page)).toBeFocused();
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(sort(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "All", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // Without a save to put there, the rows are places to go again.
  await expect(page.getByRole("link", { name: "Posters", exact: true })).toBeVisible();
});

test("by pointer: a row adds, Shift stays, a double click adds one save only", async ({ page }) => {
  await open(page);
  await row(page, "Dress").click({ modifiers: ["Shift"] });
  await shows(page, "Vessels no. 10");
  await expect(row(page, "Dress")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Meta+z");
  await row(page, "Dress").dblclick();
  await expect(left(page)).toHaveText("15 left");
  // The pointer left the focus on the row; Return is still what the bar says.
  await expect(bar(page).getByRole("button", { name: "Add to Vessels" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(last(page)).toHaveText("Added to Vessels");
  await page.locator(".sq-shell-rail").getByRole("button", { name: "Move to Trash" }).click();
  await expect(last(page)).toHaveText("Moved to Trash");
});

test("a row reached by keyboard is pressed by Return", async ({ page, browserName }) => {
  await open(page);
  await row(page, "Books").focus();
  await page.keyboard.press(`Shift+${tabKey(browserName)}`);
  await expect(row(page, "Woodblocks")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(last(page)).toHaveText("Added to Woodblocks");
  await expect(left(page)).toHaveText("15 left");
});

test("says what was done, what the save is and what Return does", async ({ page }) => {
  await open(page);
  await page.keyboard.press("1");
  await expect(said(page)).toHaveText(
    "Added to Posters. Vessels no. 11. 15 left. Return adds it to Vessels.",
  );
  await page.keyboard.press("Meta+z");
  await expect(said(page)).toHaveText(
    "Undone. Vessels no. 10. 16 left. Return adds it to Vessels.",
  );
  await expect(row(page, "Vessels")).toHaveAttribute("aria-keyshortcuts", "2");
});

test("every part has a role and a name, and nothing behind Sort is reachable", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Shift+Digit1");
  await expect(rail(page)).toMatchAriaSnapshot(`
    - navigation "Add to":
      - button "Posters" [pressed]
      - button "Vessels"
      - button "Pattern"
      - button "Tilework"
  `);
  await expect(sort(page)).toMatchAriaSnapshot(`
    - region "Sort Into Collections":
      - group "Items":
        - button "Back" [disabled]
        - text: 15 left
        - button "Next"
      - text: Added to Posters
      - button "Undo"
      - button "Done"
      - button "Next"
      - button "Choose…"
  `);
  // The stage is a named part of the window, not a dialog: the rail beside it is in use.
  await expect(page.getByRole("group", { name: "Vessels no. 10" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const reach = (selector: string) =>
    page.evaluate((s) => !document.querySelector(s)?.closest("[inert]"), selector);
  expect(await reach(".sq-shell-rail")).toBe(true);
  expect(await reach(".sq-shell-grid-area")).toBe(false);
  expect(await reach(".sq-shell-toolbar-wrap")).toBe(false);
});

test("a change the core refuses says so, and the save comes next again", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    if (window.__sortMock) window.__sortMock.refuse = "collections.addItems";
  });
  await page.keyboard.press("1");
  await expect(page.locator(".sq-toast")).toContainText(
    "Could not add to Posters: the disk is full",
  );
  await expect(last(page)).toHaveCount(0);
  await expect(left(page)).toHaveText("16 left");
  await page.evaluate(() => {
    if (window.__sortMock) window.__sortMock.refuse = null;
  });
  await shows(page, "Vessels no. 11");
  await page.keyboard.press("2");
  await shows(page, "Vessels no. 10");
});

test("Undo right after the key waits for the core, and nothing is lost", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    if (window.__sortMock) window.__sortMock.hold = true;
  });
  await page.keyboard.press("1");
  await page.keyboard.press("Meta+z");
  await shows(page, "Vessels no. 10");
  await page.evaluate(() => window.__sortMock?.release());
  await expect.poll(() => filed(page, "Vessels no. 10")).toEqual([]);
  await expect(left(page)).toHaveText("16 left");
});

test("a save that an agent moves meanwhile stays, and the bar says where it went", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const m = window.__sortMock;
    await m?.agent.call("items.trash", { ids: [m.id("Vessels no. 10")] });
  });
  await expect(bar(page)).toContainText("This item is in the Trash now.");
  await page.keyboard.press("1");
  expect(await filed(page, "Vessels no. 10")).toEqual([]);
  await page.keyboard.press("Enter");
  await shows(page, "Vessels no. 11");
});

test("notes, links, files and videos are sorted by the same keys", async ({ page }) => {
  await open(page);
  // Past the twelve pictures and the video come the link, the note and the file.
  for (let i = 0; i < 13; i++) await page.keyboard.press("j");
  await shows(page, "Type specimens to revisit");
  await expect(page.getByRole("button", { name: "Open Link" })).toBeVisible();
  await page.keyboard.press("j");
  await expect(save(page)).toHaveAttribute("aria-label", /^Looking for a warmer red/);
  // The note's own words can be edited here, and typing in them is typing.
  await page.getByRole("textbox", { name: "Note" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 1");
  await expect(save(page)).toHaveAttribute("aria-label", /^Looking for a warmer red/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("1");
  await expect(last(page)).toHaveText("Added to Posters");
  await expect(save(page)).toHaveAttribute("aria-label", /Palette export/);
});

test("zoom keys work, and Escape goes to Fit before it leaves", async ({ page }) => {
  await open(page);
  const width = () =>
    page.locator(".sq-morph-image").evaluate((i) => i.getBoundingClientRect().width);
  const fit = await width();
  await page.keyboard.press("Meta+1");
  await expect.poll(width).toBeGreaterThan(fit * 1.2);
  await page.keyboard.press("Escape");
  await expect.poll(width).toBeCloseTo(fit, 0);
  await expect(sort(page)).toBeVisible();
});

test("Command-I shows the Inspector beside the save, for this time only", async ({ page }) => {
  await open(page);
  const inspector = page.locator(".sq-shell-inspector");
  const middle = (l: ReturnType<typeof bar>) =>
    l.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.x + r.width / 2;
    });
  const picture = page.locator(".sq-morph-image");
  const glass = page.locator(".sq-sort-bar-glass");
  await expect(inspector).toBeHidden();
  await page.keyboard.press("Meta+i");
  await expect(inspector).toBeVisible();
  // The save and the bar under it make room together.
  await expect
    .poll(async () => Math.abs((await middle(picture)) - (await middle(glass))))
    .toBeLessThan(2);
  await page.keyboard.press("1");
  await shows(page, "Vessels no. 11");
  await expect(inspector).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sort(page)).toHaveCount(0);
  await page.keyboard.press("Meta+Shift+i");
  await expect(sort(page)).toBeVisible();
  await expect(save(page)).toBeFocused();
  await expect(inspector).toBeHidden();
});

test("in the narrowest window, with the Inspector, all that the bar holds can be read and pressed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 820 });
  await open(page);
  await page.keyboard.press("Meta+i");
  await expect(page.locator(".sq-shell-inspector")).toBeVisible();
  const glass = page.locator(".sq-sort-bar-glass");
  const railEnd = 204;
  /** Every part of the bar is whole, inside it and beside the sidebar. */
  const whole = () =>
    glass.evaluate((el, railEnd) => {
      const box = el.getBoundingClientRect();
      return [...el.children].every((part) => {
        const at = part.getBoundingClientRect();
        const inside = at.left >= box.left && at.right <= box.right && at.bottom <= box.bottom;
        return inside && at.left >= railEnd && at.width >= 100 && part.scrollWidth <= at.width + 1;
      });
    }, railEnd);
  const name = bar(page).locator(".sq-sort-offer-name");
  await expect(name).toHaveText("Vessels");
  await expect.poll(() => name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await expect.poll(whole).toBe(true);
  // Kept on the stage, it is Next and Choose.
  await page.keyboard.press("Shift+2");
  await expect(bar(page).getByRole("button", { name: "Next" })).toBeVisible();
  await expect.poll(whole).toBe(true);
  // The list opens beside the sidebar, not under it.
  await page.keyboard.press("c");
  await expect(field(page)).toBeFocused();
  await expect
    .poll(async () => (await page.locator(".sq-sort-list").boundingBox())?.x ?? 0)
    .toBeGreaterThanOrEqual(railEnd);
});

test("keys that Sort has no use for do nothing behind it", async ({ page }) => {
  await open(page);
  const grid = () =>
    page.evaluate(() => {
      const c = window.__squurlShell?.grid?.controller;
      return [c?.focusIdx, c?.selection.size, c?.scrollTop];
    });
  const before = await grid();
  for (const key of ["ArrowDown", "ArrowUp", "Meta+a", "x"]) await page.keyboard.press(key);
  expect(await grid()).toEqual(before);
  await shows(page, "Vessels no. 10");
});

test("what was passed over is kept, and comes last the next time", async ({ page }) => {
  await open(page, "three");
  await page.keyboard.press("j");
  await page.keyboard.press("Escape");
  const id = await page.evaluate(() => window.__sortMock?.id("Posters no. 10"));
  expect(await page.evaluate(() => window.__sortMock?.kept())).toBe(JSON.stringify([id]));
  await page.keyboard.press("Meta+Shift+i");
  await expect(save(page)).not.toHaveAttribute("aria-label", "Posters no. 10");
  await page.keyboard.press("1");
  await page.keyboard.press("1");
  await shows(page, "Posters no. 10");
});

test("the hidden rail comes for Sort, can be hidden in it, and is hidden again after", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__storyPreferences = { "rail.hidden": "true" };
  });
  await open(page, "closed");
  await expect(page.locator(".sq-shell-rail")).toHaveCount(0);
  await page.keyboard.press("Meta+Shift+i");
  await expect(row(page, "Posters")).toBeVisible();
  await page.getByRole("button", { name: "Hide Sidebar" }).click();
  await expect(page.locator(".sq-shell-rail")).toHaveCount(0);
  await page.keyboard.press("1");
  await expect(last(page)).toHaveText("Added to Posters");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-shell-rail")).toHaveCount(0);
});

test("many collections: one below the rail's end is found by typing", async ({ page }) => {
  await open(page, "many-collections");
  const scrolled = () => page.locator(".sq-shell-rail-list").evaluate((el) => el.scrollTop);
  await page.keyboard.press("c");
  await page.keyboard.type("titles 6");
  await page.keyboard.press("Enter");
  await expect(last(page)).toHaveText("Added to Titles 6");
  // The rail stays where it was, with the numbered rows in view.
  expect(await scrolled()).toBe(0);
  await expect(row(page, "Posters")).toBeVisible();
});

test("with Reduce Motion nothing travels: the picture fades where it is", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __moves: string[] }).__moves = seen;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      seen.push(JSON.stringify(frames));
      return animate.call(this, frames, options);
    };
  });
  await page.keyboard.press("1");
  await shows(page, "Vessels no. 11");
  const moves = await page.evaluate(() => (window as unknown as { __moves: string[] }).__moves);
  expect(moves.length).toBeGreaterThan(0);
  expect(moves.filter((m) => m.includes("transform"))).toEqual([]);
});
