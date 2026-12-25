import { expect, type Locator, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// Every surface of the main window with the keyboard alone, in WebKit and Chromium: Tab reaches
// every control it holds (a roving group, the grid and the menus among them, is one stop and its
// arrows go on from there), a key works one, and Escape leaves with focus back where it started.

const TABBABLE = "button, a[href], input, select, textarea, [tabindex], [contenteditable='true']";

/**
 * Marks every control in `scope` that Tab can land on and returns their names. A control Tab
 * skips on purpose has tabindex -1 (a roving group's resting members, a button whose key does
 * the same), so it is not counted.
 */
function mark(scope: Locator): Promise<string[]> {
  return scope.evaluate((root, sel) => {
    const names: string[] = [];
    // A control by role that cannot take focus at all is one the keys never reach: it fails here.
    const roles =
      "[role='button'], [role='link'], [role='checkbox'], [role='switch'], [role='tab']";
    for (const el of root.querySelectorAll<HTMLElement>(roles)) {
      if (el.matches(sel) || !el.checkVisibility() || el.closest("[inert], [aria-hidden='true']"))
        continue;
      names.push(
        `unfocusable ${el.tagName.toLowerCase()} "${el.textContent?.trim().slice(0, 40)}"`,
      );
    }
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      delete el.dataset.kb;
      if (el.tabIndex < 0 || (el as HTMLButtonElement).disabled) continue;
      // A dialog's focus guards hand focus on and are never a stop of their own.
      if (el.closest("[aria-hidden='true'], [data-base-ui-focus-guard]")) continue;
      if (!el.checkVisibility({ visibilityProperty: true }) || el.closest("[inert]")) continue;
      el.dataset.kb = String(names.length);
      const said = el.getAttribute("aria-label") ?? el.textContent ?? "";
      names.push(`${el.tagName.toLowerCase()} "${said.trim().slice(0, 40)}"`);
    }
    return names;
  }, TABBABLE);
}

/**
 * How the marked control `kb` is drawn: the outline, shadow, fill and opacity of it, its parent, what it
 * holds and their pseudo-elements. Focus is visible when this differs with focus and without.
 */
function drawn(page: Page, kb: string): Promise<string> {
  return page.evaluate((kb) => {
    const el = document.querySelector(`[data-kb="${kb}"]`);
    if (!el) return "gone";
    return [el.parentElement, el, ...el.querySelectorAll("*")]
      .flatMap((p) => (p ? [null, "::before", "::after"].map((x) => getComputedStyle(p, x)) : []))
      .map(
        (s) =>
          `${s.outlineStyle} ${s.outlineWidth} ${s.boxShadow} ${s.backgroundColor} ${s.opacity}`,
      )
      .join("|");
  }, kb);
}

/**
 * Presses Tab (Option-Tab in WebKit, which otherwise Tabs to fields only) round `scope` from where
 * focus is, and fails naming every control in it that focus never reached. Focus ends where it
 * started for a scope that holds focus (a dialog); for the window it goes round once.
 */
async function reachesAll(page: Page, browserName: string, scope: Locator): Promise<void> {
  const names = await mark(scope);
  expect(names.length, "controls to reach").toBeGreaterThan(0);
  // Where focus starts counts as reached: a popover that is not modal lets Tab go on past it.
  const start = await page.evaluate(
    () => (document.activeElement as HTMLElement | null)?.dataset.kb,
  );
  const seen = new Set<string>(start === undefined ? [] : [start]);
  // A control that looks the same with focus as without it: nobody can see where they are. A text
  // field shows its caret, so it is not asked.
  const unseen = new Set<string>();
  const focused = () =>
    page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.kb);
  let held = start;
  let lit = held === undefined ? "" : await drawn(page, held);
  for (let i = 0; i < names.length * 2 + 4; i++) {
    // One press more after the last control, so that it too is seen without focus: back, not on,
    // as going on leaves a popover or a toast.
    const last = seen.size === names.length;
    const key = tabKey(browserName);
    await page.keyboard.press(last ? key.replace("Tab", "Shift+Tab") : key);
    const at = await focused();
    if (held !== undefined && held !== at) {
      const name = names[Number(held)] ?? held;
      if ((await drawn(page, held)) === lit && !/^(input|textarea) /.test(name)) unseen.add(name);
    }
    if (at !== undefined) seen.add(at);
    held = at;
    lit = held === undefined ? "" : await drawn(page, held);
    if (last) break;
  }
  expect([...unseen], "controls that do not show they have focus").toEqual([]);
  expect(
    names.filter((_, i) => !seen.has(String(i))),
    "controls Tab never reached",
  ).toEqual([]);
}

/** Presses Tab until `target` has focus, failing after `max` presses. */
async function tabTo(page: Page, browserName: string, target: Locator, max = 60): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(tabKey(browserName));
  }
  await expect(target).toBeFocused();
}

/** To one of a group that is one stop: Tab to the group, then its arrows from the first. */
async function rowTo(
  page: Page,
  browserName: string,
  list: Locator,
  target: Locator,
  arrow = "ArrowDown",
): Promise<void> {
  await tabTo(page, browserName, list.locator("[tabindex='0']"));
  await page.keyboard.press("Home");
  for (let i = 0; i < 60; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(arrow);
  }
  await expect(target).toBeFocused();
}

/**
 * Arrows down an open menu to `item`. The menu takes focus a frame or more after it opens, and a
 * key sent before then is lost, so each press waits until focus is on one of its items.
 */
async function arrowTo(page: Page, item: Locator): Promise<void> {
  await expect(item).toBeVisible();
  const menu = page.getByRole("menu").filter({ has: item }).last();
  for (let i = 0; i < 30; i++) {
    await expect.poll(() => menu.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    if (await item.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("ArrowDown");
  }
  await expect(item).toBeFocused();
}

const grid = (page: Page) => page.getByRole("listbox", { name: "Library" });
const card = (page: Page, n: number) => page.locator(`.sq-grid [aria-posinset='${n}']`);
/** The toolbar's buttons, which are one stop. */
const actions = (page: Page) => page.getByRole("toolbar", { name: "Library actions" });

async function shell(page: Page, story = "app-shell--playground"): Promise<void> {
  await openStory(page, story);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
}

test("the rail, the toolbar and the grid: Tab reaches every control, Return works one", async ({
  page,
  browserName,
}) => {
  await shell(page);
  await page.locator("body").focus();
  await reachesAll(page, browserName, page.locator(".sq-shell"));
  const views = page.getByRole("navigation", { name: "Library views" });
  const inbox = views.getByRole("link", { name: /^Inbox/ });
  await rowTo(page, browserName, views, inbox);
  await page.keyboard.press("Enter");
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await expect(inbox).toBeFocused();
});

test("the grid: arrows move and select, Shift extends, Escape clears and focus stays", async ({
  page,
  browserName,
}) => {
  await shell(page);
  await tabTo(page, browserName, card(page, 1));
  await page.keyboard.press("ArrowRight");
  await expect(card(page, 2)).toBeFocused();
  await expect(card(page, 2)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(grid(page).getByRole("option", { selected: true })).toHaveCount(0);
  await expect(card(page, 3)).toBeFocused();
});

test("the focused view and its Inspector: every control reached, a title typed, Escape back to the card", async ({
  page,
  browserName,
}) => {
  await shell(page);
  await tabTo(page, browserName, card(page, 1));
  await page.keyboard.press("Enter");
  const view = page.locator(".sq-morph[data-open]");
  await expect(view).toBeFocused();
  await reachesAll(page, browserName, view);
  const title = view.getByRole("textbox", { name: "Title" });
  await tabTo(page, browserName, title);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Typed from the keys");
  await page.keyboard.press("Enter");
  // Escape leaves the field first, then the view.
  await page.keyboard.press("Escape");
  if (await view.isVisible()) await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  await expect(card(page, 1)).toBeFocused();
  await expect(card(page, 1)).toHaveAccessibleName("Typed from the keys");
});

test("search and its chips: a condition chosen and removed from the field, Escape keeps focus", async ({
  page,
  browserName,
}) => {
  await shell(page);
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await tabTo(page, browserName, search);
  await page.keyboard.type("tag:");
  const list = page.getByRole("listbox", { name: "Tags" });
  await expect(list).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const chips = page.locator(".sq-shell-search-chip");
  await expect(chips).toHaveCount(1);
  await expect(search).toBeFocused();
  // The chip's own remove button is the field's Backspace.
  await page.keyboard.press("Backspace");
  await expect(chips).toHaveCount(0);
  await page.keyboard.type("blue");
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
});

test("the palette: every control reached, a command run by Return, Escape back where it was", async ({
  page,
  browserName,
}) => {
  await shell(page);
  await tabTo(page, browserName, card(page, 1));
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  await expect(palette.getByRole("combobox")).toBeFocused();
  await reachesAll(page, browserName, palette);
  await tabTo(page, browserName, palette.getByRole("combobox"));
  await page.keyboard.type("Card Size: Large");
  await expect(palette.getByRole("option").first()).toHaveAccessibleName(/Card Size: Large/);
  await page.keyboard.press("Enter");
  await expect(palette).toHaveCount(0);
  await expect(card(page, 1)).toBeFocused();
  await expect(grid(page)).toHaveAttribute("data-columns", /.+/);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await expect(card(page, 1)).toBeFocused();
});

test("menus: opened by Return and Shift-F10, worked by arrows, Escape back to the opener", async ({
  page,
  browserName,
}) => {
  await shell(page);
  const view = page.getByRole("button", { name: "View", exact: true });
  await rowTo(page, browserName, actions(page), view, "ArrowRight");
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "Large" })).toBeVisible();
  await arrowTo(page, page.getByRole("menuitemradio", { name: "Large" }));
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(view).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Large" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(view).toBeFocused();
  // Focus is back before the menu has left: on a loaded machine it was still leaving when the
  // card's opened, and two menus answered to the name.
  await expect(menu).toHaveCount(0);
  // A card's menu, from the keyboard alone.
  await tabTo(page, browserName, card(page, 1));
  await page.keyboard.press("Shift+F10");
  const cardMenu = page.getByRole("menu");
  await expect(cardMenu).toBeVisible();
  await expect
    .poll(() => cardMenu.evaluate((el) => el.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(cardMenu).toHaveCount(0);
  await expect(card(page, 1)).toBeFocused();
});

test("a toast: F6 reaches its buttons, Return undoes, focus comes back to the grid", async ({
  page,
  browserName,
}) => {
  await shell(page);
  await tabTo(page, browserName, card(page, 1));
  const name = (await card(page, 1).getAttribute("aria-label")) ?? "";
  // An arrow selects the card it moves to (Space is Quick Look).
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(card(page, 1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Delete");
  const notifications = page.getByRole("region", { name: "Notifications" });
  await expect(notifications).toContainText("Moved 1 item to Trash");
  // On its own button, not on the message around it.
  await page.keyboard.press("F6");
  const undo = notifications.getByRole("button", { name: "Undo" });
  await expect(undo).toBeFocused();
  await page.keyboard.press(tabKey(browserName));
  await expect(notifications.getByRole("button", { name: "Dismiss" })).toBeFocused();
  await page.keyboard.press(tabKey(browserName).replace("Tab", "Shift+Tab"));
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(grid(page).getByRole("option", { name, exact: true })).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-grid")))
    .toBe(true);
});

test("a dialog from a card's menu: every control reached, Escape back to the card", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-collections--playground");
  const first = page.getByRole("option").nth(0);
  await tabTo(page, browserName, first);
  await page.keyboard.press("Shift+F10");
  const add = page.getByRole("menuitem", { name: "Add to Collection" });
  await arrowTo(page, add);
  await page.keyboard.press("ArrowRight");
  const create = page.getByRole("menuitem", { name: "New Collection…" });
  await arrowTo(page, create);
  await page.keyboard.press("Enter");
  const ask = page.getByRole("dialog", { name: "New Collection" });
  await expect(ask.getByRole("textbox", { name: "Collection name" })).toBeFocused();
  await reachesAll(page, browserName, ask);
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(first).toBeFocused();
});

test("Settings and its Agents page: every control reached, pages changed by keys, Escape back", async ({
  page,
  browserName,
}) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--paired");
  const search = page.getByRole("searchbox").first();
  await tabTo(page, browserName, search);
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
  await reachesAll(page, browserName, settings);
  const general = settings
    .getByRole("link", { name: "General" })
    .or(settings.getByRole("tab", { name: "General" }))
    .or(settings.getByRole("button", { name: "General", exact: true }));
  await rowTo(page, browserName, settings.getByRole("navigation"), general.first());
  await page.keyboard.press("Enter");
  await expect(settings.getByRole("heading", { name: "General", level: 1 })).toBeVisible();
  await reachesAll(page, browserName, settings);
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(search).toBeFocused();
});

test("every Settings page: every control reached", async ({ page, browserName }) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--paired");
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { level: 1 })).toBeFocused();
  const pages = settings.getByRole("navigation").locator("a, button");
  const count = await pages.count();
  expect(count, "Settings pages").toBeGreaterThan(2);
  for (let i = 0; i < count; i++) {
    const name = (await pages.nth(i).textContent())?.trim() ?? "";
    await test.step(name, async () => {
      await rowTo(page, browserName, settings.getByRole("navigation"), pages.nth(i));
      await page.keyboard.press("Enter");
      await expect(pages.nth(i)).toHaveAttribute("aria-current", "page");
      await reachesAll(page, browserName, settings);
    });
  }
});

test("the Collections page: every control reached, Return opens a collection", async ({
  page,
  browserName,
}) => {
  await shell(page);
  const collections = page.getByRole("link", { name: "Collections", exact: true });
  await rowTo(page, browserName, page.locator(".sq-mode"), collections, "ArrowRight");
  await page.keyboard.press("Enter");
  await expect(collections).toHaveAttribute("aria-current", "page");
  await reachesAll(page, browserName, page.locator(".sq-shell"));
  const first = page.getByRole("list", { name: "Collections" }).getByRole("link").first();
  await tabTo(page, browserName, first);
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-grid")).toBeVisible();
  await expect(page.locator(".sq-collections")).toHaveCount(0);
});

test("the Agents popover: opened by Return, every control reached, Escape back to the agents button", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-agents-at-work--live");
  await page.evaluate(() => window.__agentsMock?.app("Claude Desktop"));
  const agentsButton = page.locator("#sq-agents-button");
  await expect(agentsButton).toHaveAccessibleName(/is connected$/);
  await rowTo(page, browserName, actions(page), agentsButton, "ArrowRight");
  await page.keyboard.press("Enter");
  const popover = page.getByRole("dialog", { name: "Agents" });
  await expect(popover.getByRole("button", { name: "Pause All" })).toBeFocused();
  await reachesAll(page, browserName, popover);
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(agentsButton).toBeFocused();
});

test("first launch: Tab reaches every control of the empty window", async ({
  page,
  browserName,
}) => {
  await shell(page, "app-first-launch--empty");
  await page.locator("body").focus();
  await reachesAll(page, browserName, page.locator(".sq-shell"));
});

test("a button inside the grid shows the ring every other button shows", async ({
  page,
  browserName,
}) => {
  await shell(page, "app-more-like-this--end-line");
  await page.locator("body").focus();
  await reachesAll(page, browserName, page.locator(".sq-shell"));
});

test("an empty grid is not a Tab stop, which nothing on screen would show", async ({ page }) => {
  await shell(page, "app-trash--empty");
  await expect(page.locator(".sq-grid")).toHaveAttribute("tabindex", "-1");
});

test("Tab completes a suggestion once, then leaves the field; Shift-Tab always leaves", async ({
  page,
  browserName,
}) => {
  await shell(page);
  // By class: the field is a searchbox at rest and a combobox while its list is open.
  const search = page.locator(".sq-search-input");
  await tabTo(page, browserName, search);
  await page.keyboard.type("added:");
  await expect(page.getByRole("listbox", { name: "Added" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(search).toHaveValue("added:Today");
  await expect(search).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(search).not.toBeFocused();
  await tabTo(page, browserName, search);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("added:");
  await expect(page.getByRole("listbox", { name: "Added" })).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await expect(search).not.toBeFocused();
});

/** Whether a card wears the focus ring (its ::before), once its fade has ended. */
const wearsRing = (target: Locator) =>
  target.evaluate(async (el) => {
    const s = getComputedStyle(el, "::before");
    // Read first, so that a fade focus has just begun is running; at its start it looks like none.
    void s.opacity;
    const fades = el.getAnimations({ subtree: true });
    await Promise.all(fades.map((a) => a.finished.catch(() => undefined)));
    const like = el.appendChild(document.createElement("i"));
    like.style.boxShadow = "var(--sq-focus-ring)";
    const ring = getComputedStyle(like).boxShadow;
    like.remove();
    if (ring === "none") throw new Error("no such ring");
    return Number(s.opacity) !== 0 && s.boxShadow === ring;
  });

test("a card focused by a key wears the focus ring", async ({ page, browserName }) => {
  await shell(page);
  await tabTo(page, browserName, card(page, 1));
  await expect.poll(() => wearsRing(card(page, 1))).toBe(true);
});

test("with the pointer alone no card wears the focus ring; the next key brings it back", async ({
  page,
}) => {
  await shell(page);
  // Pressed but not yet selected is when the ring would show: a selected card has its own.
  for (const n of [1, 2]) {
    const box = await card(page, n).boundingBox();
    if (!box) throw new Error("no card");
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(card(page, n)).toBeFocused();
    expect(await wearsRing(card(page, n))).toBe(false);
    await page.mouse.move(x + 40, y + 40, { steps: 5 });
    expect(await wearsRing(card(page, n))).toBe(false);
    await page.mouse.up();
  }
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-grid-card:focus")).toHaveCount(1);
  await expect.poll(() => wearsRing(page.locator(".sq-grid-card:focus"))).toBe(true);
});

test("a key just before a click does not leave the ring on the card clicked", async ({ page }) => {
  await shell(page);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".sq-grid-card:focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  const box = await card(page, 2).boundingBox();
  if (!box) throw new Error("no card");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(card(page, 2)).toBeFocused();
  // Polled: the ring the arrow drew fades out.
  await expect.poll(() => wearsRing(card(page, 2))).toBe(false);
  await page.mouse.up();
});

// Each opens the samples in a new grid, which must know that the pointer came last. Their core is
// slow, as on a busy Mac: the grid stands before it has a card, and the first one takes the focus.
for (const from of ["the start", "the palette"] as const) {
  test(`samples opened by the pointer from ${from} show no focus ring`, async ({ page }) => {
    await shell(page, "app-first-launch--empty");
    await page.evaluate(() => window.__firstLaunch?.holdSamples?.());
    if (from === "the start") {
      await page.getByRole("button", { name: "Try the Sample Library" }).click();
    } else {
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Command Palette" });
      await expect(palette.getByRole("combobox")).toBeFocused();
      await page.keyboard.type("sample");
      await palette.getByRole("option", { name: "Try the Sample Library" }).click();
    }
    await expect(page.getByRole("note", { name: "Sample library" })).toBeVisible();
    await expect(page.locator(".sq-shell-start")).toHaveCount(0);
    await page.evaluate(() => window.__firstLaunch?.releaseSamples?.());
    await expect(page.locator(".sq-grid-card:focus")).toHaveCount(1);
    expect(await wearsRing(page.locator(".sq-grid-card:focus"))).toBe(false);
  });
}
