import { expect, type Locator, type Page, test } from "@playwright/test";
import { focusAtRest } from "../helpers/focus.ts";
import { hold } from "../helpers/press.ts";
import { openStory } from "../helpers/story.ts";

// The focus is never lost: after anything a person does by keyboard, once everything has come to
// rest, it is on something they can see and that makes sense there. Each walk below takes away what
// has the focus and says where it is then (`focusAtRest`), in WebKit and Chromium.

const card = (page: Page) => page.locator(".sq-shell-grid [data-idx='0']");
const bar = (page: Page) => page.locator(".sq-shell-selection[data-open]");
const toast = (page: Page) => page.locator(".sq-toast:not([data-limited])").first();
const sidebar = (page: Page) => page.locator(".sq-shell-rail");
const nothing = (page: Page) => page.locator(".sq-shell-state");
const shelf = (page: Page) => page.locator(".sq-collections [data-collection]").first();
const board = (page: Page) => page.locator(".sq-board-link").first();
const view = (page: Page) => page.locator(".sq-morph[data-open]");
const label = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const button = (at: Page | Locator, name: string | RegExp) =>
  at.getByRole("button", typeof name === "string" ? { name, exact: true } : { name }).first();
const row = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name }).first();

/** Return on a control, as from the keyboard: WebKit's Tab reaches fields only. */
async function press(control: Locator, key = "Enter"): Promise<void> {
  await control.focus();
  await expect(control).toBeFocused();
  await control.press(key);
}

async function select(page: Page, all = false): Promise<void> {
  await card(page).focus();
  await page.keyboard.press(all ? "ControlOrMeta+a" : "ArrowRight");
  await expect(bar(page)).toBeVisible();
}

async function command(page: Page, words: string, name: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.keyboard.type(words);
  await expect(palette.getByRole("option", { name }).first()).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
}

async function collections(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+2");
  await expect(shelf(page)).toBeFocused();
}

/** Deletes what a page lists, one after another, until nothing is left of it. */
async function deleteAll(first: Locator, all: Locator): Promise<void> {
  for (let left = await all.count(); left > 0; left = await all.count()) {
    await press(first, "Backspace");
    await expect.poll(() => all.count()).toBeLessThan(left);
  }
}

async function openBoard(page: Page): Promise<void> {
  await expect(page.locator(".sq-board-page")).toBeVisible();
  await focusAtRest(page);
}

const LIBRARY = "app-shell--playground";
const CARD = /^option "/;

type Walk = [does: string, story: string, go: (page: Page) => Promise<unknown>, then: RegExp];

const WALKS: Record<string, Walk[]> = {
  "cards and the selection bar": [
    [
      "the selected card is moved to the Trash by its key",
      LIBRARY,
      async (page) => {
        await select(page);
        await page.keyboard.press("Backspace");
      },
      CARD,
    ],
    [
      "the bar moves what is selected to the Trash",
      LIBRARY,
      async (page) => {
        await select(page);
        await press(button(bar(page), "Move to Trash"));
      },
      CARD,
    ],
    [
      "the bar adds it to a collection, and goes",
      LIBRARY,
      async (page) => {
        await select(page);
        await press(button(bar(page), "Add to Collection"));
        await press(row(page, /./));
      },
      CARD,
    ],
    [
      "a tag is given from the bar, which stays",
      LIBRARY,
      async (page) => {
        await select(page);
        await press(button(bar(page), "Tag"));
        await expect(page.getByRole("textbox", { name: "Tag name" })).toBeFocused();
        await page.keyboard.type("zebra");
        await page.keyboard.press("Enter");
      },
      /^button "Tag"/,
    ],
    [
      "naming a new collection for it is called off",
      LIBRARY,
      async (page) => {
        await select(page);
        await press(button(bar(page), "Add to Collection"));
        await press(row(page, "New Collection…"));
        await expect(page.getByRole("textbox", { name: "Collection name" })).toBeFocused();
        await page.keyboard.press("Escape");
      },
      /^button "Add to Collection"/,
    ],
    [
      "everything is moved to the Trash",
      LIBRARY,
      async (page) => {
        await select(page, true);
        await page.keyboard.press("Backspace");
      },
      /^section "Start your library/,
    ],
    [
      "everything is moved to the Trash and brought back from the toast",
      LIBRARY,
      async (page) => {
        await select(page, true);
        await page.keyboard.press("Backspace");
        await expect(page.locator(".sq-shell-start")).toBeVisible();
        await press(button(toast(page), "Undo"));
      },
      CARD,
    ],
    [
      "the whole Inbox is filed",
      "app-views--inbox-open",
      async (page) => {
        await select(page, true);
        await press(button(bar(page), "Add to Collection"));
        await press(row(page, /./));
        await expect(bar(page)).toHaveCount(0);
      },
      // The emptied list keeps it, its title under the ring: an undo brings the cards back there.
      /^listbox "Library"/,
    ],
  ],
  toasts: [
    [
      "Undo",
      LIBRARY,
      async (page) => {
        await select(page);
        await page.keyboard.press("Backspace");
        await press(button(toast(page), "Undo"));
      },
      CARD,
    ],
    [
      "Dismiss",
      LIBRARY,
      async (page) => {
        await select(page);
        await page.keyboard.press("Backspace");
        await press(toast(page).locator("[aria-label='Dismiss']"));
      },
      CARD,
    ],
    [
      "one that waits to be read is dismissed, with nothing in the focus before",
      "app-updates--updated",
      (page) => press(toast(page).locator("[aria-label='Dismiss']")),
      CARD,
    ],
    [
      "one goes as the sidebar comes back with its note",
      "app-backups--rail-hidden",
      async (page) => {
        await button(toast(page), "Show in Settings").focus();
        await page.keyboard.press("Control+Meta+s");
      },
      CARD,
    ],
  ],
  "a search with no results": [
    [
      "Clear Search",
      "app-shell--no-results",
      (page) => press(button(nothing(page), "Clear Search")),
      CARD,
    ],
    [
      "Show All Kinds",
      "app-views--empty-in-collection",
      (page) => press(button(nothing(page), "Show All Kinds")),
      CARD,
    ],
    [
      "Try Again, and it fails again",
      "app-shell--error-state",
      (page) => press(button(page, "Try Again")),
      /^button "Try Again"/,
    ],
  ],
  "the window's pages": [
    [
      "to Collections from a card",
      LIBRARY,
      async (page) => {
        await card(page).focus();
        await page.keyboard.press("ControlOrMeta+2");
      },
      /^link "Typography/,
    ],
    [
      "to Collections with nothing in the focus, as just after launch",
      LIBRARY,
      (page) => page.keyboard.press("ControlOrMeta+2"),
      /^link "Typography/,
    ],
    [
      "to Collections from the search field, which goes",
      LIBRARY,
      async (page) => {
        await page.getByRole("searchbox", { name: "Search the library" }).focus();
        await page.keyboard.press("ControlOrMeta+2");
      },
      /^link "Typography/,
    ],
    [
      "to Boards, of which there are none",
      LIBRARY,
      async (page) => {
        await card(page).focus();
        await page.keyboard.press("ControlOrMeta+3");
      },
      /^button "New Board"/,
    ],
    [
      "to Collections and back to the library",
      LIBRARY,
      async (page) => {
        await card(page).focus();
        await collections(page);
        await page.keyboard.press("ControlOrMeta+1");
      },
      CARD,
    ],
    [
      "to Collections by the palette, opened from a button that goes",
      LIBRARY,
      async (page) => {
        await button(page, "View").focus();
        await command(page, "go to collections", "Go to Collections");
      },
      /^link "Typography/,
    ],
  ],
  "the sidebar": [
    [
      "hidden by its key from one of its rows",
      LIBRARY,
      async (page) => {
        await sidebar(page)
          .getByRole("link", { name: /^Inbox/ })
          .focus();
        await page.keyboard.press("Control+Meta+s");
      },
      CARD,
    ],
    [
      "hidden by its key from its button",
      LIBRARY,
      async (page) => {
        await button(page, "Hide Sidebar").focus();
        await page.keyboard.press("Control+Meta+s");
      },
      /^button "Show Sidebar"/,
    ],
    [
      "hidden by its button",
      LIBRARY,
      (page) => press(button(page, "Hide Sidebar")),
      /^button "Show Sidebar"/,
    ],
    [
      "shown by the palette from its button",
      "app-rail-hidden--hidden",
      async (page) => {
        await button(page, "Show Sidebar").focus();
        await command(page, "show sidebar", "Show Sidebar");
      },
      /^button "Hide Sidebar"/,
    ],
    [
      "a note at its foot is put off",
      "app-updates--note",
      (page) => press(button(page.locator(".sq-shell-update"), "Later")),
      /^link "Hidden"/,
    ],
    [
      "hidden by its key from that note",
      "app-backups--no-room",
      async (page) => {
        await button(page.locator(".sq-shell-update"), "Dismiss").focus();
        await page.keyboard.press("Control+Meta+s");
      },
      CARD,
    ],
    [
      "the samples are left for a library with items",
      "app-first-launch--with-saves",
      async (page) => {
        await command(page, "sample", "Try the Sample Library");
        await press(button(page, "Leave"));
      },
      CARD,
    ],
    [
      "the samples are left a frame after something else that had the focus went",
      "app-first-launch--with-saves",
      async (page) => {
        await command(page, "sample", "Try the Sample Library");
        const leave = button(page, "Leave");
        await expect(leave).toBeVisible();
        await focusAtRest(page);
        await leave.evaluate(async (el: HTMLElement) => {
          const frame = () => new Promise((r) => requestAnimationFrame(r));
          await frame();
          const other = document.body.appendChild(document.createElement("button"));
          other.focus();
          other.remove();
          // It is heard of before the frame is asked for.
          await null;
          await frame();
          el.focus();
          el.click();
        });
      },
      CARD,
    ],
  ],
  "the focused view": [
    [
      "Close",
      LIBRARY,
      async (page) => {
        await press(card(page));
        await expect(view(page)).toBeVisible();
        await press(button(view(page), "Close"));
      },
      CARD,
    ],
    [
      "a title is kept with Return",
      "app-inspector--edit",
      async (page) => {
        await label(page).getByRole("textbox", { name: "Title" }).fill("Zebra");
        await page.keyboard.press("Enter");
      },
      /^dialog "/,
    ],
    [
      "a note is left with Escape",
      "app-inspector--edit",
      async (page) => {
        await label(page).getByRole("textbox", { name: "Note" }).fill("Zebra");
        await page.keyboard.press("Escape");
      },
      /^dialog "/,
    ],
    [
      "a tag is removed",
      "app-inspector--edit",
      (page) => press(button(label(page), /^Remove the tag/)),
      /^button "Remove the tag/,
    ],
  ],
  "collections and boards": [
    [
      "every collection is deleted",
      "app-collections--opened-parent",
      async (page) => {
        await collections(page);
        await deleteAll(shelf(page), page.locator(".sq-collections [data-collection]"));
      },
      /^button "New Collection"/,
    ],
    [
      "the last one is brought back by its key",
      "app-collections--opened-parent",
      async (page) => {
        await collections(page);
        await deleteAll(shelf(page), page.locator(".sq-collections [data-collection]"));
        await expect(button(nothing(page), "New Collection")).toBeFocused();
        await page.keyboard.press("ControlOrMeta+z");
      },
      /^link "/,
    ],
    [
      "the first one is not made after all",
      "app-collections--empty",
      async (page) => {
        await press(button(nothing(page), "New Collection"));
        await expect(page.getByRole("textbox", { name: "New collection name" })).toBeFocused();
        await page.keyboard.press("Escape");
      },
      /^button "New Collection"/,
    ],
    [
      "no color is chosen",
      "app-collections--playground",
      async (page) => {
        await collections(page);
        await page.keyboard.press("Shift+F10");
        await press(row(page, "Color…"));
        await expect(page.getByRole("dialog", { name: /^Color of/ })).toBeVisible();
        await focusAtRest(page);
        await page.keyboard.press("Escape");
      },
      /^link "Typography/,
    ],
    [
      "the only board is trashed",
      "app-boards--one",
      (page) => press(board(page), "Backspace"),
      /^button "New Board"/,
    ],
    [
      "the open board is trashed from its menu",
      "app-boards--page",
      async (page) => {
        await press(board(page));
        await openBoard(page);
        await press(page.locator(".sq-board-name button").nth(1));
        await press(row(page, /Trash/));
      },
      /^link "/,
    ],
    [
      "every board in the Trash is restored",
      "app-boards--trash",
      async (page) => {
        const all = page.locator(".sq-shell-head").getByRole("button", { name: /, board, / });
        for (let left = await all.count(); left > 0; left = await all.count()) {
          await press(all.first());
          await press(row(page, "Restore"));
          await expect.poll(() => all.count()).toBeLessThan(left);
        }
      },
      CARD,
    ],
    [
      "Escape lets go what is chosen on a board, and its bar goes",
      "app-boards--open",
      async (page) => {
        await openBoard(page);
        await page.keyboard.press("ControlOrMeta+a");
        await page.locator(".sq-board-page [role='toolbar'] button:visible").last().focus();
        await page.keyboard.press("Escape");
      },
      /^listbox "Poster wall"/,
    ],
  ],
  "Settings, agents and what asks": [
    [
      "Settings is closed that opened over nothing",
      "app-settings-in-app--from-general",
      async (page) => {
        await page.keyboard.press("ControlOrMeta+,");
        await expect(settings(page).getByRole("heading", { level: 1 })).toBeFocused();
        await page.keyboard.press("Escape");
      },
      CARD,
    ],
    [
      "a tag is deleted there and brought back from the toast over it",
      "app-settings-in-app--from-general",
      async (page) => {
        await page.keyboard.press("ControlOrMeta+,");
        await press(settings(page).getByRole("link", { name: "Tags" }));
        await press(button(settings(page), /^Delete “/));
        await press(button(toast(page), "Undo"));
      },
      /^h1 "Tags"/,
    ],
    [
      "an app's request is refused that came over nothing",
      "app-pairing--request",
      async (page) => {
        await expect(page.getByRole("alertdialog")).toBeVisible();
        await focusAtRest(page);
        await page.keyboard.press("Escape");
      },
      CARD,
    ],
    [
      "what an app did is undone in the agents popover",
      "app-agents-at-work--popover",
      (page) => press(button(page.getByRole("dialog", { name: "Agents" }), /^Undo/)),
      /^dialog "Agents"/,
    ],
  ],
  "Sort and Rediscover": [
    [
      "the offer is taken by its button",
      "app-sort--playground",
      (page) => press(button(page.locator(".sq-sort"), /^Add to/)),
      /^group "/,
    ],
    [
      "a step is undone by its button",
      "app-sort--playground",
      async (page) => {
        await page.keyboard.press("1");
        await press(button(page.locator(".sq-sort"), /^Undo/));
      },
      /^group "/,
    ],
    ["Sort is done", "app-sort--playground", (page) => press(button(page, "Done")), CARD],
    ["Rediscover is left", "app-rediscover--first", (page) => page.keyboard.press("Escape"), CARD],
  ],
};

for (const [place, walks] of Object.entries(WALKS))
  test.describe(place, () => {
    for (const [does, story, go, then] of walks)
      test(does, async ({ page }) => {
        await openStory(page, story);
        await go(page);
        expect(await focusAtRest(page)).toMatch(then);
      });
  });

test("a collection that another app deletes gives the focus on its row to the next one", async ({
  page,
}) => {
  await openStory(page, "app-collections--opened");
  const rows = sidebar(page).getByRole("navigation", { name: "Collections" }).getByRole("link");
  const names = await rows.allTextContents();
  // The second: the first one holds others, which would go with it.
  await rows.nth(1).focus();
  const id = (await rows.nth(1).getAttribute("href"))?.split(":")[1];
  await page.evaluate(
    (id) => window.__collectionsMock?.agent.call("collections.delete", { id: id as never }),
    id,
  );
  await expect(rows).toHaveCount(names.length - 1);
  expect(await focusAtRest(page)).toBe(`link "${names[2]}"`);
});

test("a Return held on what goes presses nothing where the focus is next", async ({ page }) => {
  await openStory(page, "app-shell--no-results");
  await button(nothing(page), "Clear Search").focus();
  await hold(page, "Enter");
  expect(await focusAtRest(page)).toMatch(CARD);
  await expect(view(page)).toHaveCount(0);
});

test("a control that was left by a press beside it takes the focus nowhere as it goes", async ({
  page,
}) => {
  await openStory(page, "app-updates--note");
  await button(page.locator(".sq-shell-update"), "Later").focus();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await page.evaluate(() => document.querySelector(".sq-shell-update")?.remove());
  expect(await focusAtRest(page)).toBe("lost: on nothing");
});

test("in a window in the background the focus waits until the person is back", async ({ page }) => {
  await openStory(page, LIBRARY);
  await sidebar(page)
    .getByRole("link", { name: /^Inbox/ })
    .focus();
  await page.evaluate(() => {
    document.hasFocus = () => false;
    document.activeElement?.remove();
  });
  expect(await focusAtRest(page)).toBe("lost: on nothing");
  await page.evaluate(() => {
    document.hasFocus = () => true;
    window.dispatchEvent(new FocusEvent("focus"));
  });
  expect(await focusAtRest(page)).toMatch(/^link "/);
});
