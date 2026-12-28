// The menu bar (lane MB1): the page describes every page item to a stand-in for the Mac host
// (`window.__menuMock`, which records what the page tells the menu bar), each enabled exactly when
// its command can run, and runs a chosen item's command as the built control does. Items are
// chosen through the host's event, never by a key or a pointer posted to the Mac.
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ viewport: { width: 1100, height: 800 } });

const STORY = "app-rail-hidden--shown-720";

/** The last description: command to "title:enabled", with ":checked" when checked. */
const described = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      (window.__menuMock?.items.at(-1) ?? []).map((i) => [
        i.command,
        `${i.title}:${i.enabled}${i.checked ? ":checked" : ""}`,
      ]),
    ),
  );
const item = async (page: Page, command: string) => (await described(page))[command];
const editing = (page: Page) => page.evaluate(() => window.__menuMock?.editing.at(-1));
const choose = (page: Page, command: string) =>
  page.evaluate((c) => window.__menuMock?.choose(c), command);
const cards = (page: Page) => page.locator(".sq-grid [aria-setsize]");
const railLink = (page: Page, name: string) =>
  page.locator(".sq-shell-rail").getByRole("link", { name, exact: true });

async function open(page: Page) {
  await openStory(page, STORY);
  await expect(cards(page).first()).toBeVisible();
  // The palette's chunk registers the shell's commands (Add, Select All, Go's pages, the card
  // sizes) just after the shell mounts, many frames later under load. Add is one of them and has
  // no other condition; Go's own items are enabled before the chunk arrives, so they cannot say.
  await expect.poll(() => item(page, "library.add")).toBe("Add…:true");
}

test("File > Open opens the card chosen last, as Return on it does", async ({ page }) => {
  await open(page);
  expect(await item(page, "item.openFocused")).toBe("Open:false");
  await cards(page).nth(1).click();
  await expect.poll(() => item(page, "item.openFocused")).toBe("Open:true");
  await choose(page, "item.openFocused");
  await expect(page.locator(".sq-morph")).toBeVisible();
});

test("every page item is described once the page has loaded, enabled exactly when it can run", async ({
  page,
}) => {
  await open(page);
  const all = await described(page);
  // The whole table: each item as its command's available() gives it, checks as the window's.
  expect(all).toEqual({
    "collection.new": "New Collection:true",
    "collection.saveHere": "Save New Items Here:false",
    "collection.saveFile": "Save Collection as File…:false",
    "board.new": "New Board:true",
    "search.keep": "Keep Search:true",
    "library.add": "Add…:true",
    // Only where the host names folders, as the Mac app does (bring-in.spec.ts).
    "library.bringIn": "Bring In a Folder…:false",
    "library.openAnother": "Open Another Library…:false",
    "item.openFocused": "Open:false",
    "selection.reveal": "Show in Finder:false",
    "selection.openFile": "Open in Default App:false",
    "selection.inSight": "Keep in Sight:false",
    "selection.hide": "Hide:false",
    "selection.trash": "Move to Trash:false",
    "history.undo": "Undo:false",
    "history.redo": "Redo:false",
    "selection.all": "Select All:true",
    "selection.none": "Deselect All:false",
    "view.search": "Find…:true",
    "order.alike": "Most Alike:false",
    "order.nearest_color": "Closest Color:false",
    "order.best_match": "Best Match:false",
    "order.newest": "Newest First:true:checked",
    "order.oldest": "Oldest First:true",
    "order.by_color": "By Color:true",
    "kinds.all": "All Kinds:true:checked",
    "kinds.image": "Images:true",
    "kinds.gif": "GIFs:true",
    "kinds.video": "Videos:true",
    "kinds.url": "Links:true",
    "kinds.post": "Posts:true",
    "kinds.note": "Notes:true",
    "kinds.file": "Files:true",
    "cards.small": "Small:true",
    "cards.medium": "Medium:true:checked",
    "cards.large": "Large:true",
    "everything.see": "See Everything:true",
    // Only while everything stands there.
    "everything.keep": "Keep as Picture:false",
    "focus.inspector": "Show Inspector:false",
    // Only for an open PDF of several pages.
    "focus.page": "Go to Page…:false",
    "rail.toggle": "Hide Sidebar:true",
    // Only where the host can draw the interface larger, as the Mac app does.
    "text.larger": "Larger Text:false",
    "text.smaller": "Smaller Text:false",
    // Only on an open board with something on it.
    "board.present": "Present:false",
    "palette.open": "Command Palette…:true",
    // Go checks where the window is and dims nothing for being current (FX3 decision 8).
    "mode.library": "Library:true:checked",
    "mode.collections": "Collections:true",
    "mode.boards": "Boards:true",
    "view.all": "All:true:checked",
    "view.inbox": "Inbox:true",
    "view.rediscover": "Rediscover:true",
    "view.hidden": "Hidden:true",
    "view.trash": "Trash:true",
    "inbox.sort": "Sort Into Collections:true",
    // Help › Sample Library (FL1 decision 9): this story's host offers no samples (decision 2).
    "library.sample": "Sample Library:false",
  });
  expect(await editing(page)).toBe(false);
  // A selection enables the items that act on it.
  await cards(page).first().click();
  await expect.poll(() => item(page, "selection.none")).toBe("Deselect All:true");
  await expect.poll(() => item(page, "selection.trash")).toBe("Move to Trash:true");
  expect(await item(page, "item.openFocused")).toBe("Open:true");
  // Under a dialog (Settings) nothing acts on the library, Hide Sidebar included, as ⌃⌘S.
  await page.keyboard.press("ControlOrMeta+Comma");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect
    .poll(async () =>
      Object.entries(await described(page))
        .filter(([, v]) => v.includes(":true"))
        .map(([k]) => k),
    )
    .toEqual([]);
  expect(await item(page, "rail.toggle")).toBe("Hide Sidebar:false");
});

test("the page says editing while the search has focus, and not after", async ({ page }) => {
  await open(page);
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await search.focus();
  await expect.poll(() => editing(page)).toBe(true);
  await search.evaluate((el) => (el as HTMLElement).blur());
  await expect.poll(() => editing(page)).toBe(false);
});

test("a chosen item acts as the built control does: Trash, Oldest First, Deselect All", async ({
  page,
}) => {
  await open(page);
  await choose(page, "view.trash");
  await expect(railLink(page, "Trash")).toHaveAttribute("aria-current", "page");
  await choose(page, "view.all");
  await expect(railLink(page, "All")).toHaveAttribute("aria-current", "page");
  await choose(page, "order.oldest");
  await expect.poll(() => item(page, "order.oldest")).toBe("Oldest First:true:checked");
  expect(await item(page, "order.newest")).toBe("Newest First:true");
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(
    page.getByRole("menu").getByRole("menuitemradio", { name: "Oldest First", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await cards(page).first().click();
  await expect(page.locator(".sq-grid [aria-selected='true']")).toHaveCount(1);
  await expect.poll(() => item(page, "selection.none")).toBe("Deselect All:true");
  await choose(page, "selection.none");
  await expect(page.locator(".sq-grid [aria-selected='true']")).toHaveCount(0);
  await expect.poll(() => item(page, "selection.none")).toBe("Deselect All:false");
});

test("Go › Collections switches the window; Go checks where it is and dims neither", async ({
  page,
}) => {
  await open(page);
  await choose(page, "mode.collections");
  await expect(
    page.getByRole("navigation", { name: "Mode" }).getByRole("link", { name: "Collections" }),
  ).toHaveAttribute("aria-current", "page");
  await expect.poll(() => item(page, "mode.collections")).toBe("Collections:true:checked");
  expect(await item(page, "mode.library")).toBe("Library:true");
  // In Collections no place is checked.
  for (const id of ["view.all", "view.inbox", "view.hidden", "view.trash"])
    expect(await item(page, id)).not.toContain(":checked");
  // The View menu's choices are the library's: disabled here, as the window has no View menu.
  expect(await item(page, "order.newest")).toBe("Newest First:false:checked");
  await choose(page, "mode.library");
  await expect.poll(() => item(page, "mode.library")).toBe("Library:true:checked");
  expect(await item(page, "view.all")).toBe("All:true:checked");
  await choose(page, "view.trash");
  await expect.poll(() => item(page, "view.trash")).toBe("Trash:true:checked");
  expect(await item(page, "view.all")).toBe("All:true");
  // Choosing the page that shows changes nothing.
  await choose(page, "mode.library");
  await expect(railLink(page, "Trash")).toHaveAttribute("aria-current", "page");
});

test("editing follows every text field: a field in Settings, a new collection's name, the note; never left on after a field goes", async ({
  page,
}) => {
  await open(page);
  // The new collection's name, named in place: removed while it has focus.
  await choose(page, "collection.new");
  const name = page.getByRole("textbox", { name: "New collection name" });
  await expect(name).toBeFocused();
  await expect.poll(() => editing(page)).toBe(true);
  await name.press("Escape");
  await expect(name).toHaveCount(0);
  await expect.poll(() => editing(page)).toBe(false);
  // The note in the Inspector of the focused view (New Collection went to Collections).
  await choose(page, "mode.library");
  await cards(page).first().click();
  await page.keyboard.press("Enter");
  // It has none yet: the offer opens the field, which leaves with nothing in it.
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByRole("button", { name: "Add a Note" }).click();
  const note = inspector.getByRole("textbox", { name: "Note" });
  await expect(note).toBeFocused();
  await expect.poll(() => editing(page)).toBe(true);
  await note.evaluate((el) => (el as HTMLElement).blur());
  await expect.poll(() => editing(page)).toBe(false);
  await page.keyboard.press("Escape");
  // A field inside Settings, then Settings closed with the field focused.
  await page.keyboard.press("ControlOrMeta+Comma");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("link", { name: "Tags" }).click();
  const find = settings.getByRole("searchbox", { name: "Find a tag" });
  await find.focus();
  await expect.poll(() => editing(page)).toBe(true);
  await find.press("Escape");
  await expect.poll(() => editing(page)).toBe(false);
});

test("a held ⌘K toggles the palette once: its repeats are taken, so Command Palette… does not run too", async ({
  page,
}) => {
  await open(page);
  const press = (repeat: boolean) =>
    page.evaluate((r) => {
      const e = new KeyboardEvent("keydown", {
        key: "k",
        code: "KeyK",
        metaKey: true,
        repeat: r,
        bubbles: true,
        cancelable: true,
      });
      (document.activeElement ?? document.body).dispatchEvent(e);
      return e.defaultPrevented;
    }, repeat);
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  expect(await press(false)).toBe(true);
  await expect(palette).toBeVisible();
  expect(await press(true)).toBe(true);
  await expect(palette).toBeVisible();
  expect(await press(false)).toBe(true);
  await expect(palette).toHaveCount(0);
  await expect.poll(() => item(page, "palette.open")).toBe("Command Palette…:true");
  expect(await press(true)).toBe(true);
  await expect(palette).toHaveCount(0);
});

test("Command Palette… chosen while a menu of the window is open opens the palette with its field focused", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await choose(page, "palette.open");
  const field = page.getByRole("combobox", {
    name: "Search items, collections, tags and commands",
  });
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(field).toBeFocused();
  // Guard: focus must not leave the palette later; only its absence can be checked.
  await page.waitForTimeout(1200);
  await expect(field).toBeFocused();
});

test("the window at its smallest, 720 by 500, describes the same items, with the sidebar folded", async ({
  page,
}) => {
  await open(page);
  const wide = await described(page);
  expect(wide["rail.toggle"]).toBe("Hide Sidebar:true");
  await page.setViewportSize({ width: 720, height: 500 });
  await expect.poll(() => described(page)).toEqual({ ...wide, "rail.toggle": "Show Sidebar:true" });
});

test("Move to Trash chosen twice at once acts once: one save moved, one change to undo", async ({
  page,
}) => {
  await open(page);
  await cards(page).first().click();
  await expect.poll(() => item(page, "selection.trash")).toBe("Move to Trash:true");
  await page.evaluate(() => {
    window.__menuMock?.choose("selection.trash");
    window.__menuMock?.choose("selection.trash");
  });
  await expect.poll(() => item(page, "selection.trash")).toBe("Move to Trash:false");
  await expect.poll(() => item(page, "history.undo")).toBe("Undo:true");
  // Guard: no second move may follow the first; only its absence can be checked.
  await page.waitForTimeout(500);
  await expect(page.getByText("Moved 1 item to Trash")).toHaveCount(1);
  await choose(page, "history.undo");
  await expect.poll(() => item(page, "history.undo")).toBe("Undo:false");
});

test("over an empty library's start there is no sidebar to show and nothing to find", async ({
  page,
}) => {
  await openStory(page, "app-rail-hidden--hidden-empty");
  await expect.poll(() => item(page, "library.add")).toBe("Add…:true");
  expect(await item(page, "rail.toggle")).toBe("Show Sidebar:false");
  expect(await item(page, "view.search")).toBe("Find…:false");
  expect(await item(page, "view.all")).toBe("All:true:checked");
  // A place that shows its own page brings the window's controls, and their items.
  await choose(page, "view.trash");
  await expect.poll(() => item(page, "view.search")).toBe("Find…:true");
  expect(await item(page, "rail.toggle")).toBe("Show Sidebar:true");
});
