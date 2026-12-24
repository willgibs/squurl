// FX3: the page's keys behind an open menu or popover, About with Settings open, Closest Color in
// the menu bar, the palette's checked kind rows and Add's one picker, on the mock core with the
// stand-in for the Mac host's menu bar (RailHidden.stories.tsx). A page item the menu bar runs
// only when the page did not take its key (MainMenu.swift), so a taken key is a key the menu bar
// never sees.
import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const expect = baseExpect.configure({ timeout: 60_000 });

test.use({ viewport: { width: 1100, height: 800 } });

const item = (page: Page, command: string) =>
  page.evaluate((c) => {
    const i = window.__menuMock?.items.at(-1)?.find((x) => x.command === c);
    return i ? `${i.title}:${i.enabled}${i.checked ? ":checked" : ""}` : "";
  }, command);
const choose = (page: Page, command: string) =>
  page.evaluate((c) => window.__menuMock?.choose(c), command);
const cards = (page: Page) => page.locator(".sq-grid [aria-setsize]");
const setSize = (page: Page) => cards(page).first().getAttribute("aria-setsize");
/** The id of the save at `idx` in the grid's rows, and every id loaded. */
const idAt = (page: Page, idx: number) =>
  page.evaluate((i) => String(window.__squurlShell?.grid?.controller.rows.idAt(i) ?? ""), idx);
const ids = (page: Page) =>
  page.evaluate(() => {
    const c = window.__squurlShell?.grid?.controller;
    return c ? Array.from({ length: c.rows.count }, (_, i) => String(c.rows.idAt(i) ?? "")) : [];
  });
const selected = (page: Page) => page.locator(".sq-grid [aria-selected='true']");
const palette = (page: Page) => page.getByRole("dialog", { name: "Command Palette" });
const paletteField = (page: Page) =>
  page.getByRole("combobox", { name: "Search items, collections, tags and commands" });

async function open(page: Page, story = "shown-720") {
  await openStory(page, `app-rail-hidden--${story}`);
  await expect(cards(page).first()).toBeVisible();
  // Once the palette's chunk has registered the shell's commands (menu-bar.spec.ts says why Add).
  await expect.poll(() => item(page, "library.add")).toBe("Add…:true");
  // Every keydown, to read its `defaultPrevented` once the page's own listeners have all run:
  // read when it is asked for, as the shell re-adds its listeners after this one when a view
  // changes.
  await page.evaluate(() => {
    const w = window as unknown as { __prevented: KeyboardEvent[] };
    w.__prevented = [];
    window.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey) w.__prevented.push(e);
    });
  });
}
const lastPrevented = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __prevented: KeyboardEvent[] }).__prevented.at(-1)?.defaultPrevented,
  );

/** Each key pressed in `within`, each taken (so the menu bar's Undo, Select All, Move to Trash
 * never run). A menu opened by a click takes focus a frame or more after it shows (many frames
 * under load); a key pressed before then goes to its trigger, where ⌘A selects every save, so the
 * keys wait until focus is inside. */
async function keysTaken(page: Page, within: Locator, keys: readonly string[]) {
  await expect.poll(() => within.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (const key of keys) {
    await page.keyboard.press(key);
    expect(await lastPrevented(page), key).toBe(true);
  }
}
const threeKeysTaken = (page: Page, within: Locator) =>
  keysTaken(page, within, ["Meta+z", "Meta+a", "Meta+Backspace"]);

test("in an open card menu ⌘Z and ⌘A are taken and do nothing; ⌘⌫, which its row shows, moves that card to Trash", async ({
  page,
}) => {
  await open(page);
  await cards(page).first().click();
  await expect.poll(() => item(page, "selection.trash")).toBe("Move to Trash:true");
  await choose(page, "selection.trash");
  await expect.poll(() => item(page, "history.undo")).toBe("Undo:true");
  // The library's size, not the cards drawn: a card can come into the window after the trash
  // settles (seen under load), where only an undo or a second move changes the size.
  const count = Number(await setSize(page));
  const target = await idAt(page, 1);
  await cards(page).nth(1).click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Move to Trash" })).toContainText("⌘⌫");
  await expect(selected(page)).toHaveCount(1);
  await keysTaken(page, menu, ["Meta+z", "Meta+a"]);
  await expect(menu).toBeVisible();
  // Guard: no undo or select may follow the keys; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(Number(await setSize(page))).toBe(count);
  await expect(selected(page)).toHaveCount(1);

  await page.keyboard.press("Meta+Backspace");
  expect(await lastPrevented(page)).toBe(true);
  await expect(menu).toHaveCount(0);
  await expect.poll(() => setSize(page)).toBe(String(count - 1));
  await expect.poll(() => ids(page)).not.toContain(target);
  expect(target).not.toBe("");
  // One move only: the menu bar's Move to Trash never ran too.
  await page.waitForTimeout(300);
  expect(Number(await setSize(page))).toBe(count - 1);
});

test("a trash card's menu shows no key, so ⌘⌫ does nothing there; a collection's F2 renames it", async ({
  page,
}) => {
  await open(page);
  await cards(page).first().click();
  await expect.poll(() => item(page, "selection.trash")).toBe("Move to Trash:true");
  await choose(page, "selection.trash");
  await choose(page, "view.trash");
  await expect(cards(page)).toHaveCount(1);
  const menu = page.getByRole("menu");
  await cards(page).first().click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Delete Forever…" })).toBeVisible();
  await threeKeysTaken(page, menu);
  await expect(menu).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await choose(page, "mode.collections");
  await page.locator(".sq-collection-link").first().click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toContainText("F2");
  await keysTaken(page, menu, ["Meta+z"]);
  await expect(menu).toBeVisible();
  await page.keyboard.press("F2");
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: /^Rename / })).toBeFocused();
});

/** A menu is open: an item the menu bar runs closes it first, and then runs. */
test("a menu bar item closes an open card menu and then runs: Undo, and Find… with the focus", async ({
  page,
}) => {
  await open(page);
  await cards(page).first().click();
  await expect.poll(() => item(page, "selection.trash")).toBe("Move to Trash:true");
  const full = Number(await setSize(page));
  await choose(page, "selection.trash");
  await expect.poll(() => setSize(page)).toBe(String(full - 1));
  await expect.poll(() => item(page, "history.undo")).toBe("Undo:true");
  const menu = page.getByRole("menu");
  await cards(page).nth(1).click({ button: "right" });
  await expect(menu).toBeVisible();
  await choose(page, "history.undo");
  await expect(menu).toHaveCount(0);
  await expect.poll(() => setSize(page)).toBe(String(full));

  // With its submenu open too. The menu gives focus back as it closes; the field takes it after.
  await cards(page).nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add to Collection" }).hover();
  await expect(menu).toHaveCount(2);
  await choose(page, "view.search");
  await expect(menu).toHaveCount(0);
  const search = page.locator("input[aria-label='Search this view']");
  await expect(search).toBeFocused();
  // Guard: the grid must not take the focus back; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(search).toBeFocused();
});

test("a menu bar item closes a trash card's menu and a collection's menu, and then runs", async ({
  page,
}) => {
  await open(page);
  await cards(page).first().click();
  await expect.poll(() => item(page, "selection.trash")).toBe("Move to Trash:true");
  await choose(page, "selection.trash");
  await choose(page, "view.trash");
  const menu = page.getByRole("menu");
  await cards(page).first().click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Delete Forever…" })).toBeVisible();
  await choose(page, "rail.toggle");
  await expect(menu).toHaveCount(0);
  await expect.poll(() => item(page, "rail.toggle")).toBe("Show Sidebar:true");

  await choose(page, "mode.collections");
  await page.locator(".sq-collection-link").first().click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Delete Collection" })).toBeVisible();
  await choose(page, "rail.toggle");
  await expect(menu).toHaveCount(0);
  await expect.poll(() => item(page, "rail.toggle")).toBe("Hide Sidebar:true");
});

test("in the open Color popover and the Kinds menu the three keys are taken and do nothing", async ({
  page,
}) => {
  await open(page);
  const count = await cards(page).count();
  await page.locator("input[aria-label='Search this view']").click();
  await page.locator(".sq-shell-suggest-form", { hasText: /^Color$/ }).click();
  const popover = page.locator(".sq-shell-colors");
  await expect(popover).toBeVisible();
  await popover.locator(".sq-swatch-button").first().focus();
  await threeKeysTaken(page, popover);
  await expect(popover).toBeVisible();
  await expect(selected(page)).toHaveCount(0);
  await expect(cards(page)).toHaveCount(count);
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);

  await page.getByRole("button", { name: "View", exact: true }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await threeKeysTaken(page, menu);
  await expect(menu).toBeVisible();
  await expect(selected(page)).toHaveCount(0);
});

test("in a popover's text field ⌘A selects the field's text and ⌘Z undoes typing", {
  tag: "@mac",
}, async ({ page }) => {
  await open(page);
  // Two saves selected: the selection bar's Tag popover, with its field.
  await cards(page).first().click();
  await cards(page)
    .nth(1)
    .click({ modifiers: ["Meta"] });
  await expect(selected(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Tag", exact: true }).click();
  const field = page.locator(".sq-shell-tag-popover input");
  await expect(field).toBeVisible();
  await field.focus();
  await page.keyboard.type("moodboard");
  await page.keyboard.press("Meta+a");
  expect(await lastPrevented(page)).toBe(false);
  expect(
    await field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]),
  ).toEqual([0, 9]);
  await expect(selected(page)).toHaveCount(2);
  await page.keyboard.press("Meta+z");
  expect(await lastPrevented(page)).toBe(false);
  await expect(field).not.toHaveValue("moodboard");
});

test("About Squurl with Settings already open turns Settings to About, focus at its heading", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("ControlOrMeta+Comma");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
  await page.evaluate(() => window.__menuMock?.about());
  const about = settings.getByRole("heading", { level: 1, name: "Squurl" });
  await expect(about).toBeVisible();
  await expect(about).toBeFocused();
});

test("under a Color chip View › Closest Color shows enabled and checked, unchecked once another order is chosen", async ({
  page,
}) => {
  await open(page);
  expect(await item(page, "order.nearest_color")).toBe("Closest Color:false");
  const search = page.locator("input[aria-label='Search this view']");
  await search.fill("color:F05A28");
  await expect(page.locator(".sq-shell-suggest [role='option']").first()).toHaveText("F05A28");
  await page.keyboard.press("Enter");
  await expect.poll(() => item(page, "order.nearest_color")).toBe("Closest Color:true:checked");
  expect(await item(page, "order.newest")).toBe("Newest First:true");
  expect(await item(page, "order.alike")).toBe("Most Alike:false");
  await choose(page, "order.newest");
  await expect.poll(() => item(page, "order.newest")).toBe("Newest First:true:checked");
  expect(await item(page, "order.nearest_color")).toBe("Closest Color:true");
  await choose(page, "order.nearest_color");
  await expect.poll(() => item(page, "order.nearest_color")).toBe("Closest Color:true:checked");
});

test("the palette's kind rows carry the check while their kind is on, and lose it once turned off", async ({
  page,
}) => {
  await open(page);
  await choose(page, "kinds.image");
  await expect.poll(() => item(page, "kinds.image")).toBe("Images:true:checked");
  const row = (name: string) => palette(page).getByRole("option", { name: new RegExp(`^${name}`) });
  await page.keyboard.press("ControlOrMeta+k");
  await paletteField(page).fill("Show:");
  await expect(row("Show: Images")).toHaveAttribute("aria-checked", "true");
  await expect(row("Show: Images").locator(".sq-palette-end .sq-menu-check svg")).toHaveCount(1);
  await expect(row("Show: Videos")).toHaveAttribute("aria-checked", "false");
  await expect(row("Show: Videos").locator(".sq-menu-check")).toHaveCount(0);
  // A row that sets rather than turns says no state.
  await expect(row("Show: All Kinds")).not.toHaveAttribute("aria-checked");
  await row("Show: Images").click();
  await expect(palette(page)).toHaveCount(0);
  await expect.poll(() => item(page, "kinds.image")).toBe("Images:true");
  await page.keyboard.press("ControlOrMeta+k");
  await paletteField(page).fill("Show:");
  await expect(row("Show: Images")).toHaveAttribute("aria-checked", "false");
  await expect(palette(page).locator(".sq-menu-check")).toHaveCount(0);
});

test("while the open panel Add opened is open, every Add does nothing; once it settles Add asks again", async ({
  page,
}) => {
  await open(page, "shown-picker");
  const picks = () => page.evaluate(() => window.__menuMock?.picks ?? 0);
  const add = page.locator(".sq-toolbar").getByRole("button", { name: "Add", exact: true });
  await add.click();
  await expect.poll(picks).toBe(1);
  // A second click of Add (a click of its own, not a double click's second), File › Add… and
  // the palette's Add.
  await add.click();
  await choose(page, "library.add");
  await page.keyboard.press("ControlOrMeta+k");
  await paletteField(page).fill("Add");
  await palette(page).getByRole("option", { name: /^Add/ }).first().click();
  await expect(palette(page)).toHaveCount(0);
  // Guard: no second panel may be asked for; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await picks()).toBe(1);
  await expect(page.getByText(/Could not add/)).toHaveCount(0);
  // Settled (canceled): Add asks again.
  await page.evaluate(() => window.__menuMock?.settlePick());
  await expect.poll(() => item(page, "library.add")).toBe("Add…:true");
  await choose(page, "library.add");
  await expect.poll(picks).toBe(2);
  // Refused: the built toast shows and the guard is let go.
  await page.evaluate(() => window.__menuMock?.settlePick(true));
  await expect(page.getByText(/Could not add/)).toBeVisible();
  await choose(page, "library.add");
  await expect.poll(picks).toBe(3);
});
