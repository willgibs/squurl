import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The library's main surface through the accessibility tree, in WebKit and Chromium: Playwright's
// own ARIA snapshots and role-based locators only, no audit library.

const STORY = "app-shell--playground";

const grid = (page: Page) => page.getByRole("listbox", { name: "Library" });
/** The grid's own live region (selection counts). */
const gridLive = (page: Page) => page.locator(".sq-grid-live:not([data-announcer])");
/** The shell's live region (undo, the focused view). */
const announcer = (page: Page) => page.locator("[data-announcer]");

async function total(page: Page): Promise<number> {
  return page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);
}

test.beforeEach(async ({ page }) => {
  await openStory(page, STORY);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
});

test("landmarks lead to the rail, the toolbar and the grid", async ({ page }) => {
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Toolbar" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("listbox", { name: "Library" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Toolbar" })).toMatchAriaSnapshot(`
    - region "Toolbar":
      - navigation "Mode":
        - link "Library"
        - link "Collections"
      - searchbox "Search the library"
      - toolbar "Library actions":
        - button "View"
        - 'button "Agents: none working"'
        - button "Add"
  `);
  // ARIA snapshots carry no aria-current, so the current mode is checked on the link.
  await expect(
    page.getByRole("navigation", { name: "Mode" }).getByRole("link", { name: "Library" }),
  ).toHaveAttribute("aria-current", "page");
});

test("the rail is navigation with the current destination marked", async ({ page }) => {
  const views = page.getByRole("navigation", { name: "Library views" });
  await expect(views).toMatchAriaSnapshot(`
    - navigation "Library views":
      - link "All"
      - link /^Inbox(, \\d+)?$/
      - navigation "Collections"
      - link "Hidden"
      - link "Trash"
  `);
  await expect(views.getByRole("link", { name: "All", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // The count is part of the name, set apart from the label.
  const inbox = views.getByRole("link", { name: /^Inbox/ });
  const count = await inbox.locator(".sq-rail-count").count();
  if (count > 0) await expect(inbox).toHaveAccessibleName(/^Inbox, \d+$/);
  await inbox.click();
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await expect(views.getByRole("link", { name: "All", exact: true })).not.toHaveAttribute(
    "aria-current",
  );
  // Collections are their own named group.
  const collections = page.getByRole("navigation", { name: "Collections" });
  if ((await collections.count()) > 0) {
    await expect(collections.getByRole("link").first()).toBeVisible();
  }
});

test("a card has a role, a useful name, its position and its selection state", async ({ page }) => {
  const n = await total(page);
  const cards = grid(page).getByRole("option");
  const first = cards.first();
  await expect(first).toHaveAttribute("aria-posinset", "1");
  await expect(first).toHaveAttribute("aria-setsize", String(n));
  await expect(first).toHaveAttribute("aria-selected", "false");
  // Every mounted card is named, never by its id, and its image is not read a second time.
  const named = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return [...document.querySelectorAll<HTMLElement>(".sq-grid [role='option']")].map((el) => ({
      name: el.getAttribute("aria-label") ?? "",
      id: String(ctl?.rows.idAt(Number(el.dataset.idx)) ?? ""),
    }));
  });
  expect(named.length).toBeGreaterThan(0);
  for (const { name, id } of named) {
    expect(name.trim()).not.toBe("");
    expect(name).not.toContain(id);
    expect(name).not.toMatch(/^[0-9a-f]{16,}/i);
  }
  const name = named[0]?.name ?? "";
  const snap = await first.ariaSnapshot();
  expect(snap).not.toContain("img");
  await expect(cards.first()).toMatchAriaSnapshot(`- option ${JSON.stringify(name)}`);
  await expect(grid(page).getByRole("option", { name, exact: true }).first()).toBeVisible();
});

test("a card can be pressed the way assistive technology presses it", async ({ page }) => {
  const first = grid(page).getByRole("option").first();
  const second = grid(page).getByRole("option").nth(1);
  // A press with no pointer before it (AXPress, a default action, element.click()).
  await first.dispatchEvent("click");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(first).toBeFocused();
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(1);
  await expect(gridLive(page)).toHaveText("1 selected");
  // A second press adds to the selection, as Space does in a multi-select list.
  await second.dispatchEvent("click");
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(2);
  await expect(gridLive(page)).toHaveText("2 selected");
  await expect(page.getByRole("toolbar", { name: "Selection" })).toMatchAriaSnapshot(`
    - toolbar "Selection":
      - text: 2 selected
      - button "Clear Selection"
      - button "Tag"
      - button "Move to Trash"
  `);
  // Pressing a selected card takes it out again; clearing is announced.
  await first.dispatchEvent("click");
  await second.dispatchEvent("click");
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(0);
  await expect(gridLive(page)).toHaveText("Selection cleared");
});

test("a real click still selects just that card", async ({ page }) => {
  const cards = grid(page).getByRole("option");
  await cards.nth(1).click();
  await cards.nth(2).click();
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(1);
  await expect(cards.nth(2)).toHaveAttribute("aria-selected", "true");
  // Clicking the selected card again, or double-clicking it, never toggles it off.
  await cards.nth(2).click();
  await expect(cards.nth(2)).toHaveAttribute("aria-selected", "true");
  await cards.nth(2).dblclick();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(1);
  await expect(cards.nth(2)).toHaveAttribute("aria-selected", "true");
});

test("names from the web are cleaned before anyone hears them", async ({ page }) => {
  await page.evaluate(() =>
    window.__shellMock?.agent.call("items.add", {
      inputs: [{ kind: "note", text: "x", title: "\u202eevil\u202c <b>bold</b>\nline" }],
    }),
  );
  const card = grid(page).getByRole("option", { name: "evil <b>bold</b> line", exact: true });
  await expect(card).toHaveCount(1);
  expect(await card.locator("b").count()).toBe(0);
});

test("the focused view is a modal dialog: focus moves in, steps are read, focus comes back", async ({
  page,
}) => {
  await expect(grid(page)).toHaveAccessibleDescription(/Return to open/);
  const first = grid(page).getByRole("option").first();
  const name = (await first.getAttribute("aria-label")) ?? "";
  await first.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name, exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  // Focus is in the dialog, which reads its own name; nothing else announces the opening.
  await expect(dialog).toBeFocused();
  const inspector = dialog.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByRole("textbox", { name: "Title" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close" })).toBeVisible();
  // Everything behind it is out of reach.
  for (const sel of [".sq-shell-grid-area", ".sq-shell-rail", ".sq-shell-toolbar-wrap"]) {
    expect(await page.locator(sel).evaluate((el) => (el as HTMLElement).inert)).toBe(true);
  }
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".sq-morph"))).toBe(true);
  await dialog.focus();
  // J steps to the next item, which is read by name, once.
  const next =
    (await page.locator(".sq-grid [aria-posinset='2']").getAttribute("aria-label")) ?? "";
  await page.keyboard.press("j");
  await expect(announcer(page)).toHaveText(next);
  // Cmd+Z is still the shell's in the focused view (never WebKit's text undo).
  const undoPrevented = await page.evaluate(() => {
    const e = new KeyboardEvent("keydown", {
      key: "z",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.activeElement?.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(undoPrevented).toBe(true);
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();
  // Focus returns to the card the view was on, and the page is reachable again.
  const second = page.locator(".sq-grid [aria-posinset='2']");
  await expect(second).toBeFocused();
  expect(await page.locator(".sq-shell-rail").evaluate((el) => (el as HTMLElement).inert)).toBe(
    false,
  );
});

test("holding J reads only the item it stops on", async ({ page }) => {
  const first = grid(page).getByRole("option").first();
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeFocused();
  // Count every change the live region makes while J repeats.
  await page.evaluate(() => {
    const el = document.querySelector("[data-announcer]");
    const w = window as unknown as { __said: string[] };
    w.__said = [];
    if (el)
      new MutationObserver(() => {
        if (el.textContent) w.__said.push(el.textContent);
      }).observe(el, { childList: true, characterData: true, subtree: true });
  });
  for (let i = 0; i < 8; i++) await page.keyboard.press("j", { delay: 0 });
  const last =
    (await page.locator(".sq-grid [aria-posinset='9']").getAttribute("aria-label")) ?? "";
  await expect(announcer(page)).toHaveText(last);
  // Guard: no further announcement may follow the last; only its absence can be checked.
  await page.waitForTimeout(500);
  const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said);
  expect(said.length).toBeLessThanOrEqual(2);
  expect(said.at(-1)).toBe(last);
  // The region is clipped to nothing and never takes focus.
  const box = await announcer(page).boundingBox();
  expect((box?.width ?? 0) * (box?.height ?? 0)).toBeLessThanOrEqual(1);
  await expect(announcer(page)).not.toBeFocused();
});

test("one main landmark, and every landmark named", async ({ page }) => {
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("banner")).toHaveCount(0);
  const landmarks = await page.evaluate(() =>
    [...document.querySelectorAll("main, aside, nav, [role='region'], section[aria-label]")]
      .filter((el) => !el.closest("[inert], [aria-hidden='true']"))
      .filter((el) => getComputedStyle(el).visibility !== "hidden")
      .map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute("aria-label") ?? ""}`.trim()),
  );
  for (const l of landmarks) expect(l, "named landmark").toMatch(/^(main|\S+ .+)$/);
  expect(landmarks).toContain("aside Sidebar");
  expect(landmarks).toContain("div Toolbar");
});

test("a save, a move to Trash and an undo are announced", async ({ page }) => {
  const before = await total(page);
  const notifications = page.getByRole("region", { name: "Notifications" });
  await expect(notifications).toHaveAttribute("aria-live", "polite");
  await page.evaluate(() =>
    window.__shellMock?.agent.call("items.add", { inputs: [{ kind: "note", text: "x" }] }),
  );
  await expect.poll(() => total(page)).toBe(before + 1);
  await grid(page).getByRole("option").first().click();
  await page.keyboard.press("Delete");
  await expect(notifications).toContainText("Moved 1 item to Trash");
  await notifications.getByRole("button", { name: "Undo" }).click();
  await expect(announcer(page)).toHaveText("Undone: Moved 1 item to Trash");
  await expect.poll(() => total(page)).toBe(before + 1);
});

test("a view emptied by keys keeps the focus and shows it, and an undo brings its cards back under it", async ({
  page,
}) => {
  await page.locator('.sq-shell-rail a[href="#inbox"]').click();
  const cards = page.locator(".sq-shell-grid [role='option']");
  await cards.first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  const title = page.getByRole("heading", { name: "The Inbox is empty" });
  await expect(title).toBeVisible();
  await expect(page.locator(".sq-shell-grid")).toBeFocused();
  await expect(page.locator(".sq-shell-selection[data-open]")).toHaveCount(0);
  const ring = () => title.evaluate((el) => getComputedStyle(el, "::before").boxShadow);
  expect(await ring()).not.toBe("none");
  // A press of the pointer needs no ring to say where it was.
  await title.click();
  expect(await ring()).toBe("none");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(cards.first()).toBeVisible();
});

test("the card size menu exposes which size is chosen", async ({ page }) => {
  await page.getByRole("button", { name: "View", exact: true }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitemradio", { name: "Medium" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(menu.getByRole("menuitemradio", { name: "Small" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await menu.getByRole("menuitemradio", { name: "Large" }).click();
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByRole("menuitemradio", { name: "Large" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});
