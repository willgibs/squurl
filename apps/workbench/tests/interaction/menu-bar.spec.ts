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
  // The palette's chunk registers the shell's commands just after the shell mounts.
  await expect.poll(() => item(page, "mode.collections")).toBe("Collections:true");
}

test("every page item is described once the page has loaded, enabled exactly when it can run", async ({
  page,
}) => {
  await open(page);
  const all = await described(page);
  expect(Object.keys(all)).toHaveLength(34);
  expect(all).toMatchObject({
    "collection.new": "New Collection:true",
    "library.add": "Add…:true",
    "selection.trash": "Move to Trash:false",
    "selection.none": "Deselect All:false",
    "selection.openFile": "Open in Default App:false",
    "history.undo": "Undo:false",
    "selection.all": "Select All:true",
    "view.search": "Find…:true",
    "order.alike": "Most Alike:false",
    "order.newest": "Newest First:true:checked",
    "order.oldest": "Oldest First:true",
    "kinds.all": "All Kinds:true:checked",
    "focus.inspector": "Show Inspector:false",
    "rail.toggle": "Hide Sidebar:true",
    "palette.open": "Command Palette…:true",
    "mode.library": "Library:false",
    "mode.collections": "Collections:true",
    "view.trash": "Trash:true",
  });
  expect(await editing(page)).toBe(false);
  // A selection enables the items that act on it.
  await cards(page).first().click();
  await expect.poll(() => item(page, "selection.none")).toBe("Deselect All:true");
  await expect.poll(() => item(page, "selection.trash")).toBe("Move to Trash:true");
  // Under a dialog (Settings) nothing acts on the library; Hide Sidebar stays as built.
  await page.keyboard.press("ControlOrMeta+Comma");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect
    .poll(async () =>
      Object.entries(await described(page))
        .filter(([, v]) => v.includes(":true"))
        .map(([k]) => k),
    )
    .toEqual(["rail.toggle"]);
});

test("the page says editing while the search has focus, and not after", async ({ page }) => {
  await open(page);
  const search = page.getByRole("searchbox", { name: "Search this view" });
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
    page.getByRole("menu").getByRole("menuitemradio", { name: "Oldest first", exact: true }),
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

test("Go › Collections switches the window; then Collections is disabled and Library enabled", async ({
  page,
}) => {
  await open(page);
  await choose(page, "mode.collections");
  await expect(
    page.getByRole("navigation", { name: "Mode" }).getByRole("link", { name: "Collections" }),
  ).toHaveAttribute("aria-current", "page");
  await expect.poll(() => item(page, "mode.collections")).toBe("Collections:false");
  expect(await item(page, "mode.library")).toBe("Library:true");
  // The View menu's choices are the library's: disabled here, as the window has no View menu.
  expect(await item(page, "order.newest")).toBe("Newest First:false:checked");
  await choose(page, "mode.library");
  await expect.poll(() => item(page, "mode.library")).toBe("Library:false");
});
