import { expect as baseExpect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory, remountStory } from "../helpers/story.ts";

// The library's views and order (board R11-2, as chosen): the View menu's order and kinds, the
// kind chip, the empty result's two ways out, and the Inbox's line. Most viewed waits until views
// are counted: a stored one reads as Newest first.

// Every step waits on a condition; these limits only bound a hang on a loaded machine.
test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ viewport: { width: 1280, height: 800 } });

const PLAYGROUND = "app-shell--playground";

const viewButton = (page: Page) => page.getByRole("button", { name: "View", exact: true });
const menu = (page: Page) => page.getByRole("menu");
const kind = (page: Page, name: string) =>
  menu(page).getByRole("menuitemcheckbox", { name, exact: true });
const order = (page: Page, name: string) =>
  menu(page).getByRole("menuitemradio", { name, exact: true });
const chip = (page: Page) => page.locator(".sq-shell-kind-chip");
const card = (page: Page, idx: number) =>
  page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);
/** Each kind the contract knows: its label in the View menu and its word in a sentence. */
const KIND_NAMES: Record<string, [string, string]> = {
  image: ["Images", "images"],
  gif: ["GIFs", "GIFs"],
  video: ["Videos", "videos"],
  url: ["Links", "links"],
  post: ["Posts", "posts"],
  note: ["Notes", "notes"],
  file: ["Files", "files"],
};
/** Focus is somewhere on the page, never lost to its body. */
const focusKept = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName ?? "BODY"))
    .not.toBe("BODY");

async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}

/** The grid's total and the kind of each loaded card, from the grid itself. */
async function shown(page: Page): Promise<{ total: number; kinds: string[] }> {
  return page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const items = [...Array(ctl?.rows.count ?? 0).keys()].map((i) => ctl?.record(i));
    const loaded = items.filter((r) => r !== undefined);
    return {
      total: ctl?.total ?? -1,
      kinds: loaded.map((r) => r.kind),
    };
  });
}

test("an order is one choice: the first card changes, and it is remembered after a restart", async ({
  page,
}) => {
  await openStory(page, PLAYGROUND);
  await settle(page);
  const first = await card(page, 0).getAttribute("aria-label");
  await viewButton(page).click();
  await expect(order(page, "Newest First")).toHaveAttribute("aria-checked", "true");
  await order(page, "Oldest First").click();
  await expect(menu(page)).toBeHidden();
  await expect(card(page, 0)).not.toHaveAttribute("aria-label", first ?? "");
  await expect(chip(page)).toHaveCount(0);
  const oldest = await card(page, 0).getAttribute("aria-label");
  expect(await page.evaluate(() => window.__shellMock?.preferences.initial["library.order"])).toBe(
    '"oldest"',
  );
  // Another view keeps the window's order: Inbox, then All again.
  await page.getByRole("link", { name: /^Inbox/ }).click();
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(card(page, 0)).toHaveAttribute("aria-label", oldest ?? "");
  await remountStory(page, page.locator(".sq-grid").first(), () => window.__remountShell?.());
  await settle(page);
  await expect(card(page, 0)).toHaveAttribute("aria-label", oldest ?? "");
  await viewButton(page).click();
  await expect(order(page, "Oldest First")).toHaveAttribute("aria-checked", "true");
});

test("two kinds ticked: the menu stays open, one chip lists both, its × shows every kind", async ({
  page,
}) => {
  await openStory(page, PLAYGROUND);
  await settle(page);
  const before = (await shown(page)).total;
  await viewButton(page).click();
  await kind(page, "Videos").click();
  await expect(menu(page)).toBeVisible();
  await kind(page, "GIFs").click();
  await expect(kind(page, "Videos")).toHaveAttribute("aria-checked", "true");
  await expect(kind(page, "All Kinds")).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(chip(page)).toHaveCount(1);
  await expect(chip(page)).toHaveText("Videos, GIFs");
  await expect.poll(async () => (await shown(page)).total).toBeLessThan(before);
  const { kinds } = await shown(page);
  expect(kinds.length).toBeGreaterThan(0);
  expect(kinds.every((k) => k === "video" || k === "gif")).toBe(true);
  // Words typed beside the chip narrow the same result further.
  const field = page.getByRole("searchbox", { name: "Search the library" });
  await field.fill("zzzz");
  await expect(page.getByRole("heading", { name: "No results for “zzzz”" })).toBeVisible();
  const state = page.locator(".sq-shell-state");
  await expect(state.getByRole("button", { name: "Show All Kinds" })).toBeVisible();
  await state.getByRole("button", { name: "Clear Search" }).click();
  await expect(field).toHaveValue("");
  await expect(chip(page)).toHaveText("Videos, GIFs");
  await page.getByRole("button", { name: "Remove Videos, GIFs" }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(field).toBeFocused();
  await expect.poll(async () => (await shown(page)).total).toBe(before);
});

test("the capsule's clear button removes the chip, alone or with words", async ({ page }) => {
  await openStory(page, PLAYGROUND);
  await settle(page);
  const before = (await shown(page)).total;
  const field = page.getByRole("searchbox", { name: "Search the library" });
  const clear = page.locator(".sq-search-clear");
  await expect(clear).toHaveCount(0);
  for (const words of ["", "dusk"]) {
    await viewButton(page).click();
    await kind(page, "Videos").click();
    await page.keyboard.press("Escape");
    await expect(chip(page)).toHaveText("Videos");
    if (words) await field.fill(words);
    await expect(clear).toHaveAccessibleName("Clear Search");
    await clear.click();
    await expect(chip(page)).toHaveCount(0);
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    await expect(clear).toHaveCount(0);
    await expect.poll(async () => (await shown(page)).total).toBe(before);
  }
});

test("the empty result in a collection: Search the library keeps the kinds and goes to All", async ({
  page,
}) => {
  await openStory(page, "app-views--empty-in-collection");
  await settle(page);
  await expect(page.getByRole("heading", { name: "No videos in Swiss" })).toBeVisible();
  await expect(page.getByText("Show every kind, or look in the whole library.")).toBeVisible();
  await page.getByRole("button", { name: "Search the Library" }).click();
  await expect(page.getByRole("link", { name: "All", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await focusKept(page);
  await expect(chip(page)).toHaveText("Videos");
  await expect.poll(async () => (await shown(page)).kinds.length).toBeGreaterThan(0);
  expect((await shown(page)).kinds.every((k) => k === "video")).toBe(true);
  // Back in the collection, Show all kinds lifts the filter and shows what it holds.
  await page.getByRole("link", { name: "Swiss" }).click();
  await page.getByRole("button", { name: "Show All Kinds" }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect.poll(async () => (await shown(page)).total).toBe(4);
  await focusKept(page);
});

test("the empty result in All offers only Show all kinds", async ({ page }) => {
  await openStory(page, "app-views--empty-in-all");
  await settle(page);
  await expect(page.getByRole("heading", { name: "No files in the library" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Search the Library" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show All Kinds" }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect.poll(async () => (await shown(page)).total).toBeGreaterThan(0);
  await focusKept(page);
});

test("the View menu by keyboard: arrows move, Return ticks a kind and keeps it open", async ({
  page,
}) => {
  await openStory(page, PLAYGROUND);
  await settle(page);
  await viewButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(order(page, "Newest First")).toBeFocused();
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown");
  await expect(kind(page, "Videos")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(kind(page, "Videos")).toHaveAttribute("aria-checked", "true");
  await expect(menu(page)).toBeVisible();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowUp");
  await expect(order(page, "Oldest First")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeHidden();
  await expect(viewButton(page)).toBeFocused();
  await expect(chip(page)).toHaveText("Videos");
  expect(await page.evaluate(() => window.__shellMock?.preferences.initial["library.order"])).toBe(
    '"oldest"',
  );
});

test("a kind acts once on a double click and on a held Return", async ({ page }) => {
  await openStory(page, PLAYGROUND);
  await settle(page);
  await viewButton(page).click();
  await kind(page, "Images").dblclick();
  await expect(kind(page, "Images")).toHaveAttribute("aria-checked", "true");
  await expect(menu(page)).toBeVisible();
  await expect(chip(page)).toHaveText("Images");
  // A held Return: the first press and one repeat.
  await kind(page, "Videos").focus();
  await expect(kind(page, "Videos")).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(kind(page, "Videos")).toHaveAttribute("aria-checked", "true");
  await expect(chip(page)).toHaveText("Images, Videos");
});

// KNOWN in Chromium, outside this lane: a choice that closes its menu closes it on the first click
// of a double click, so the second click lands on the card under the menu, selects it and opens it.
// The built Card size menu did the same on main. WebKit, the app's engine, keeps the second click.
test("a double click on Oldest first does not reach the card under the menu", async ({
  page,
  browserName,
}) => {
  test.fixme(
    browserName === "chromium",
    "known in Chromium, which is not the app's engine: the second click reaches the card under the menu",
  );
  await openStory(page, PLAYGROUND);
  await settle(page);
  await viewButton(page).click();
  await order(page, "Oldest First").dblclick();
  await expect(menu(page)).toBeHidden();
  // Guard: the second click must not reach the card; only its absence can be checked.
  await page.waitForTimeout(500);
  expect(await page.locator(".sq-morph[data-open]").count()).toBe(0);
  expect(await page.getByRole("option", { selected: true }).count()).toBe(0);
});

test("Inbox lists only items in no collection; one added to a collection leaves it", async ({
  page,
}) => {
  await openStory(page, "app-views--inbox-open");
  await settle(page);
  await expect(page.getByText("Items that are in no collection yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Inbox/ })).toHaveAttribute("aria-current", "page");
  const loose = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const ids = [...Array(ctl?.rows.count ?? 0).keys()].map((i) => ctl?.record(i));
    return { total: ctl?.total ?? -1, inSome: ids.filter((r) => r?.collectionIds.length) };
  });
  expect(loose.total).toBeGreaterThan(0);
  expect(loose.inSome).toEqual([]);
  const first = await card(page, 0).getAttribute("aria-label");
  await page.evaluate(async () => {
    const m = window.__viewsMock;
    const ctl = window.__squurlShell?.grid?.controller;
    if (!m || !ctl) throw new Error("no story hooks");
    const { collections } = await m.client.call("collections.list", {});
    const into = collections[0];
    if (!into) throw new Error("no collection");
    await m.client.call("collections.addItems", { id: into.id, itemIds: [ctl.rows.idAt(0)] });
  });
  await expect.poll(async () => (await shown(page)).total).toBe(loose.total - 1);
  await expect(card(page, 0)).not.toHaveAttribute("aria-label", first ?? "");
});

/** The rail's scrolling list, its rows and the two pinned rows, as boxes on the page. */
async function rail(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      const name = el.getAttribute("aria-label") ?? el.textContent ?? "";
      return { name, x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const list = document.querySelector(".sq-shell-rail-list");
    const aside = document.querySelector(".sq-shell-rail");
    if (!list || !aside) throw new Error("no rail");
    return {
      rail: box(aside),
      list: box(list),
      scrollTop: list.scrollTop,
      max: list.scrollHeight - list.clientHeight,
      wide: list.scrollWidth > list.clientWidth,
      rows: [...list.querySelectorAll(".sq-rail-row")].map(box),
      foot: [...document.querySelectorAll(".sq-shell-rail-foot .sq-rail-row")].map(box),
    };
  });
}

/** The name of the focused element, as the tests read it. */
const focusedName = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return a ? (a.getAttribute("aria-label") ?? a.textContent ?? "") : "";
  });

test("thirty collections: the list scrolls and Hidden and Trash stay at the rail's foot", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-views--rail-scrolled");
  await settle(page);
  const list = page.locator(".sq-shell-rail-list");
  await list.evaluate((el) => {
    el.scrollTop = 0;
  });
  const top = await rail(page);
  // All, Inbox and Rediscover, then the thirty.
  expect(top.rows).toHaveLength(33);
  expect(top.foot.map((r) => r.name)).toEqual(["Hidden", "Trash"]);
  expect(top.max).toBeGreaterThan(0);
  const [hidden, trash] = top.foot;
  if (!hidden || !trash) throw new Error("no foot");
  // The foot is inside the rail and below the list; the list never runs under it.
  expect(hidden.y).toBeGreaterThanOrEqual(top.list.y + top.list.h);
  expect(trash.y).toBeGreaterThanOrEqual(hidden.y + hidden.h);
  expect(trash.y + trash.h).toBeLessThanOrEqual(top.rail.y + top.rail.h);
  // The wheel over the list scrolls it to its end; the foot does not move.
  const at = await list.boundingBox();
  if (!at) throw new Error("no list box");
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.wheel(0, 4000);
  await expect.poll(async () => (await rail(page)).scrollTop).toBeGreaterThanOrEqual(top.max - 1);
  const end = await rail(page);
  expect(end.foot).toEqual(top.foot);
  const last = end.rows.at(-1);
  const first = end.rows[0];
  if (!last || !first) throw new Error("no rows");
  expect(last.name).toBe("Night photos");
  expect(last.y + last.h).toBeLessThanOrEqual(end.list.y + end.list.h);
  expect(first.y + first.h).toBeLessThanOrEqual(end.list.y);
  // From the top again, the key back from Hidden reaches the last collection and shows it.
  await list.evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.getByRole("link", { name: "Hidden", exact: true }).focus();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
  expect(await focusedName(page)).toBe("Night photos");
  await expect.poll(async () => (await rail(page)).scrollTop).toBeGreaterThan(0);
  const shown = await rail(page);
  const focused = shown.rows.at(-1);
  if (!focused) throw new Error("no rows");
  expect(focused.y).toBeGreaterThanOrEqual(shown.list.y);
  expect(focused.y + focused.h).toBeLessThanOrEqual(shown.list.y + shown.list.h);
  expect(shown.foot).toEqual(top.foot);
});

test("names a person cannot trust: rows keep their height and order, and the foot stays", async ({
  page,
}) => {
  await openStory(page, "app-views--rail-scrolled");
  await settle(page);
  const before = await rail(page);
  const names = [
    "Moodboard ".repeat(20).trim(),
    "W".repeat(200),
    "\u202Eevil name",
    "\u2067isolate\u202Bembed",
    "tab\there\nline\u0007bell",
    "\u200B\u200C\u200D\u2060\uFEFF",
    "Trash",
    "Hidden",
    "\u0422rash",
    // The core trims spaces, so these are names that only look empty.
    "\u2800",
    "\u3164",
    "\u115F",
    "\u00AD\u00AD",
  ];
  await page.evaluate(async (all) => {
    const m = window.__viewsMock;
    if (!m) throw new Error("no story hooks");
    for (const name of all) await m.client.call("collections.create", { name });
  }, names);
  await expect
    .poll(async () => (await rail(page)).rows.length)
    .toBe(before.rows.length + names.length);
  const list = page.locator(".sq-shell-rail-list");
  for (const scrollTop of [0, 1e6]) {
    await list.evaluate((el, t) => {
      el.scrollTop = t;
    }, scrollTop);
    const now = await rail(page);
    // The foot holds only the two bins and has not moved; a collection named Trash is a list row.
    expect(now.foot).toEqual(before.foot);
    expect(now.wide).toBe(false);
    expect(now.max).toBeGreaterThan(before.max);
    // Every row is one line high, inside the rail, and below the one before it.
    now.rows.forEach((r, i) => {
      expect(r.h, r.name).toBe(30);
      expect(r.x + r.w, r.name).toBeLessThanOrEqual(now.rail.x + now.rail.w);
      const prev = now.rows[i - 1];
      if (prev) expect(r.y, r.name).toBeGreaterThanOrEqual(prev.y + prev.h);
    });
  }
  const views = page.getByRole("navigation", { name: "Library views" });
  await expect(page.locator(".sq-shell-rail-foot").getByRole("link")).toHaveText([
    "Hidden",
    "Trash",
  ]);
  await expect(
    views.getByRole("navigation", { name: "Collections" }).getByRole("link"),
  ).toHaveCount(30 + names.length);
});

test("Inbox empty keeps its own words, under the line", async ({ page }) => {
  await openStory(page, "app-views--inbox-empty");
  await settle(page);
  await expect(page.getByText("Items that are in no collection yet.")).toBeVisible();
  const state = page.locator(".sq-shell-state");
  await expect(state.getByText("The Inbox is empty")).toBeVisible();
  await expect(state.getByText("Items that are in no collection show here.")).toBeVisible();
  await expect(page.getByText("Everything is in a collection.")).toHaveCount(0);
});

test("Inbox, All, Inbox: the line and its room show only in the Inbox", async ({ page }) => {
  await openStory(page, "app-views--inbox-open");
  await settle(page);
  const views = page.getByRole("navigation", { name: "Library views" });
  const line = page.getByText("Items that are in no collection yet.");
  /** The first card's top, from the grid's own top. */
  const inset = () =>
    page.evaluate(() => {
      const grid = document.querySelector(".sq-shell-grid")?.getBoundingClientRect();
      const first = document
        .querySelector(".sq-shell-grid [role='option'][data-idx='0']")
        ?.getBoundingClientRect();
      return grid && first ? Math.round(first.y - grid.y) : -1;
    });
  await expect(line).toBeVisible();
  await expect.poll(inset).toBe(112);
  const inbox = (await shown(page)).total;
  for (const name of ["All", "Inbox"]) {
    const link = views.getByRole("link", { name: new RegExp(`^${name}(, \\d+)?$`) });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await settle(page);
    await expect(line).toHaveCount(name === "Inbox" ? 1 : 0);
    await expect.poll(inset).toBe(name === "Inbox" ? 112 : 64);
    const total = (await shown(page)).total;
    if (name === "All") expect(total).toBeGreaterThan(inbox);
    else expect(total).toBe(inbox);
  }
  // The line rides with the cards, so they never run under it, and leaves the window with them.
  const grid = page.locator(".sq-shell-grid");
  const at = await grid.boundingBox();
  if (!at) throw new Error("no grid box");
  for (const by of [40, 400]) {
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.wheel(0, by);
    await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBeGreaterThanOrEqual(by - 1);
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    const lineBox = await line.boundingBox();
    const cardBox = await card(page, 0).boundingBox();
    if (!lineBox) throw new Error("no line box");
    // It follows the first 120 px, 8 px above the first cards, and is out of the window after.
    const bottom = lineBox.y + lineBox.height;
    if (by < 120 && cardBox) {
      expect(bottom).toBeLessThanOrEqual(cardBox.y);
      expect(bottom).toBeGreaterThanOrEqual(cardBox.y - 9);
    } else expect(bottom).toBeLessThanOrEqual(at.y);
  }
});

/** Selects the first card of the Inbox and adds it to Swiss from the selection bar. */
async function addFirstToSwiss(page: Page): Promise<void> {
  await openStory(page, "app-views--inbox-open");
  await settle(page);
  const before = (await shown(page)).total;
  const first = await card(page, 0).getAttribute("aria-label");
  await card(page, 0).click();
  const bar = page.getByRole("toolbar", { name: "Selection" });
  await bar.getByRole("button", { name: "Add to Collection" }).click();
  await page.getByRole("menuitem", { name: "Swiss" }).click();
  await expect(page.getByText("Added 1 item to Swiss")).toBeVisible();
  await expect.poll(async () => (await shown(page)).total).toBe(before - 1);
  await expect(card(page, 0)).not.toHaveAttribute("aria-label", first ?? "");
}

test("a card added to a collection from the selection bar leaves the Inbox", async ({ page }) => {
  await addFirstToSwiss(page);
});

test("after the card leaves, focus is not lost to the page body", async ({ page }) => {
  await addFirstToSwiss(page);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.locator(".sq-shell-selection")).toHaveAttribute("inert", "");
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  // The grid's own rule, as after Delete: the card that took the place of the one that left.
  await expect(card(page, 0)).toBeFocused();
});

test("the rail's rows by keyboard, in order, with their names", async ({ page, browserName }) => {
  await openStory(page, "app-views--inbox-open");
  await settle(page);
  const tab = tabKey(browserName);
  const views = page.getByRole("navigation", { name: "Library views" });
  await views.getByRole("link", { name: "All", exact: true }).focus();
  const names: string[] = [];
  for (let i = 0; i < 11; i++) {
    names.push(await focusedName(page));
    await page.keyboard.press(tab);
  }
  expect(names).toEqual([
    "All",
    "Inbox, 38",
    "Rediscover",
    "Typography",
    "Motion",
    "Interiors",
    "Posters",
    "Swiss",
    "Color studies",
    "Hidden",
    "Trash",
  ]);
  for (const name of ["All", "Hidden", "Trash"]) {
    const link = views.getByRole("link", { name, exact: true });
    await expect(link).toHaveAccessibleName(name);
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(link).toHaveAttribute("aria-current", "page");
  }
});

test("the Order holds Newest first and Oldest first; a stored Most viewed reads as Newest first, unwritten", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__storyPreferences = { "library.order": '"most_viewed"' };
  });
  await openStory(page, PLAYGROUND);
  await settle(page);
  await viewButton(page).click();
  await expect(
    menu(page).getByRole("group", { name: "Order" }).getByRole("menuitemradio"),
  ).toHaveText(["Newest First", "Oldest First", "By Color"]);
  await expect(order(page, "Newest First")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await card(page, 0).hover();
  await expect(page.locator(".sq-shell-grid .sq-grid-caption")).toHaveCount(0);
  const stored = () =>
    page.evaluate(() => window.__shellMock?.preferences.initial["library.order"]);
  expect(await stored()).toBe('"most_viewed"');
  await viewButton(page).click();
  await order(page, "Oldest First").click();
  await expect.poll(stored).toBe('"oldest"');
});

test("a change of view keeps the typed words, and the chip does the same", async ({ page }) => {
  await openStory(page, PLAYGROUND);
  await settle(page);
  const field = page.getByRole("searchbox", { name: /^Search / });
  await viewButton(page).click();
  await kind(page, "Videos").click();
  await page.keyboard.press("Escape");
  await field.fill("dusk");
  for (const [name, place] of [
    [/^Inbox/, "the Inbox"],
    ["Swiss", "Swiss"],
    ["Hidden", "Hidden"],
    ["Trash", "the Trash"],
    ["All", "the library"],
  ] as const) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(field).toHaveValue("dusk");
    // One name for it, wherever it looks.
    await expect(field).toHaveAccessibleName(`Search ${place}`);
    await expect(chip(page)).toHaveText("Videos");
  }
  // Words and kinds with no result: Show all kinds lifts the kinds and keeps focus on the page.
  await field.fill("zzzz");
  const state = page.locator(".sq-shell-state");
  // The overlay is chosen per render: wait for the one that answers "zzzz", or the click can land
  // on the one for "dusk" as it is replaced, and a click on a replaced element does nothing.
  await expect(state.getByText("No results for “zzzz”")).toBeVisible();
  await state.getByRole("button", { name: "Show All Kinds" }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(field).toHaveValue("zzzz");
  await focusKept(page);
});

test("the Trash with kinds chosen keeps its line, and Empty Trash… counts every item in it", async ({
  page,
}) => {
  await openStory(page, "app-trash--open");
  await settle(page);
  const all = (await shown(page)).total;
  await expect.poll(async () => (await shown(page)).kinds.length).toBe(all);
  const { kinds } = await shown(page);
  const some = kinds[0] ?? "";
  const absent = Object.keys(KIND_NAMES).find((k) => !kinds.includes(k)) ?? "";
  expect(kinds.some((k) => k !== some)).toBe(true);
  const emptyTrashSays = async (n: number) => {
    await page.getByRole("button", { name: "Empty Trash…" }).click();
    const dialog = page.getByRole("dialog", { name: "Empty the Trash?" });
    await expect(dialog).toContainText(`All ${n} items in the Trash will be deleted forever`);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  };
  const choose = async (id: string) => {
    await viewButton(page).click();
    await kind(page, KIND_NAMES[id]?.[0] ?? "").click();
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();
  };
  await choose(some);
  await expect.poll(async () => (await shown(page)).total).toBeLessThan(all);
  await expect(page.getByText("Items in the Trash are deleted after 30 days.")).toBeVisible();
  await emptyTrashSays(all);
  // A kind the Trash does not hold: the empty result, and the line still offers Empty Trash….
  await page.getByRole("button", { name: `Remove ${KIND_NAMES[some]?.[0]}` }).click();
  await choose(absent);
  const title = `No ${KIND_NAMES[absent]?.[1]} in the Trash`;
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText("Items in the Trash are deleted after 30 days.")).toBeVisible();
  await emptyTrashSays(all);
});

test("the Trash under Oldest first: a card's one hover caption is its days left", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__storyPreferences = { "library.order": '"oldest"' };
  });
  await openStory(page, "app-trash--open");
  await settle(page);
  const idx = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const moved = window.__trashMock?.moved[0];
    if (!ctl || moved === undefined) return -1;
    return [...Array(ctl.rows.count).keys()].findIndex((i) => ctl.rows.idAt(i) === moved);
  });
  expect(idx).toBeGreaterThanOrEqual(0);
  await card(page, idx).hover();
  await expect(card(page, idx).locator(".sq-grid-caption")).toHaveText("12 days left");
  await expect(card(page, idx).locator(".sq-card-source")).toHaveCount(1);
  await expect(page.locator(".sq-shell-grid").getByText(/^Viewed /)).toHaveCount(0);
});

test("names and words a person cannot trust: the title keeps its order; chip and capsule hold", async ({
  page,
}) => {
  await openStory(page, "app-views--empty-in-collection");
  await settle(page);
  const title = page.locator(".sq-shell-state-title");
  await expect(title).toHaveText("No videos in Swiss");
  const id = await page.evaluate(async () => {
    const m = window.__viewsMock;
    if (!m) throw new Error("no story hooks");
    const { collections } = await m.client.call("collections.list", {});
    return String(collections.find((x) => x.name === "Swiss")?.id ?? "");
  });
  const c = String.fromCodePoint;
  const names = [
    `${c(0x202e)}evil name`,
    `${c(0x2067)}isolate${c(0x202b)}embed`,
    `tab${c(9)}here${c(10)}line${c(7)}bell`,
    `${c(0x200b, 0x2060, 0xfeff)}Swiss`,
    `${c(0x405)}wiss`,
    "W".repeat(200),
    "Moodboard ".repeat(20).trim(),
    c(0x2800),
  ];
  const area = await page.locator(".sq-shell-grid-area").boundingBox();
  const unsafe = (text: string) =>
    [...text].some((ch) => {
      const n = ch.codePointAt(0) ?? 0;
      return (
        n < 0x20 ||
        n === 0x7f ||
        (n >= 0x200b && n <= 0x200f) ||
        (n >= 0x202a && n <= 0x202e) ||
        (n >= 0x2060 && n <= 0x2069) ||
        n === 0xfeff
      );
    });
  let before = "No videos in Swiss";
  for (const name of names) {
    await page.evaluate(
      async ([target, n]) => {
        const m = window.__viewsMock;
        if (!m) throw new Error("no story hooks");
        const { collections } = await m.client.call("collections.list", {});
        const into = collections.find((x) => String(x.id) === target);
        if (!into) throw new Error("no collection");
        await m.client.call("collections.update", { id: into.id, name: n });
      },
      [id, name] as const,
    );
    await expect.poll(async () => (await title.textContent()) ?? "").not.toBe(before);
    const text = (await title.textContent()) ?? "";
    before = text;
    expect(text.startsWith("No videos in "), text).toBe(true);
    expect(text.slice("No videos in ".length).trim(), text).not.toBe("");
    expect(unsafe(text), text).toBe(false);
    const box = await title.boundingBox();
    expect(box && area && box.x >= area.x && box.x + box.width <= area.x + area.width, text).toBe(
      true,
    );
  }
  // Words beside the chip: the toolbar, the capsule and the chip keep their place and size.
  await page.getByRole("link", { name: "All", exact: true }).click();
  const field = page.getByRole("searchbox", { name: "Search the library" });
  const boxes = () =>
    page.evaluate(() =>
      [".sq-shell-toolbar", ".sq-search", ".sq-shell-kind-chip"].map((s) => {
        const b = document.querySelector(s)?.getBoundingClientRect();
        return b ? [b.x, b.y, b.width, b.height].map(Math.round) : null;
      }),
    );
  const rest = await boxes();
  for (const words of [
    ...names.slice(0, 5),
    "x".repeat(300),
    `${c(0x202e)}${"y".repeat(4999)}`,
    "   ",
  ]) {
    await field.fill(words);
    await expect(chip(page)).toHaveText("Videos");
    expect(await boxes(), words.slice(0, 20)).toEqual(rest);
  }
});

test("a click outside closes the View menu and keeps what was ticked", async ({ page }) => {
  await openStory(page, PLAYGROUND);
  await settle(page);
  await viewButton(page).click();
  await kind(page, "Links").click();
  await expect(menu(page)).toBeVisible();
  const box = await page.getByRole("searchbox", { name: "Search the library" }).boundingBox();
  if (!box) throw new Error("no search field");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(menu(page)).toBeHidden();
  await expect(chip(page)).toHaveText("Links");
});

test("a tag view's empty result is in the library, with the tag token before the chip", async ({
  page,
}) => {
  await openStory(page, "app-views--empty-in-tag");
  await settle(page);
  await expect(
    page.getByRole("heading", { name: "No videos, GIFs, or links in the library" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Search the Library" })).toHaveCount(0);
  await expect(page.getByText("Show every kind, or look in the whole library.")).toHaveCount(0);
  const tokens = await page.evaluate(() =>
    [...document.querySelectorAll(".sq-search .sq-shell-tag-token")].map((el) =>
      el.classList.contains("sq-shell-kind-chip"),
    ),
  );
  expect(tokens).toEqual([false, true]);
  await expect(chip(page)).toHaveText("Videos, GIFs, Links");
});
