import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The library's views (board R11-2, as chosen): Unsorted lists the saves in no collection.

// Every step waits on a condition; these limits only bound a hang on a loaded machine.
test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ viewport: { width: 1280, height: 800 } });

const card = (page: Page, idx: number) =>
  page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);

async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}

/** The grid's total and the kind and view count of each loaded card, from the grid itself. */
async function shown(page: Page): Promise<{ total: number; kinds: string[]; views: number[] }> {
  return page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const items = [...Array(ctl?.rows.count ?? 0).keys()].map((i) => ctl?.record(i));
    const loaded = items.filter((r) => r !== undefined);
    return {
      total: ctl?.total ?? -1,
      kinds: loaded.map((r) => r.kind),
      views: loaded.map((r) => r.viewCount),
    };
  });
}

test("Unsorted lists only items in no collection; one added to a collection leaves it", async ({
  page,
}) => {
  await openStory(page, "app-views--unsorted-open");
  await settle(page);
  await expect(page.getByText("Saves that are in no collection yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Unsorted" })).toHaveAttribute(
    "aria-current",
    "page",
  );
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
  expect(top.rows).toHaveLength(34);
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

test("Unsorted, Inbox, Unsorted, All, Unsorted: the line and its room show only in Unsorted", async ({
  page,
}) => {
  await openStory(page, "app-views--unsorted-open");
  await settle(page);
  const views = page.getByRole("navigation", { name: "Library views" });
  const line = page.getByText("Saves that are in no collection yet.");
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
  const unsorted = (await shown(page)).total;
  // Inbox sends the same query as Unsorted, so only the line and its room tell them apart.
  for (const name of ["Inbox", "Unsorted", "All", "Unsorted"]) {
    const link = views.getByRole("link", { name: new RegExp(`^${name}(, \\d+)?$`) });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await settle(page);
    await expect(line).toHaveCount(name === "Unsorted" ? 1 : 0);
    await expect.poll(inset).toBe(name === "Unsorted" ? 112 : 64);
    const total = (await shown(page)).total;
    if (name === "All") expect(total).toBeGreaterThan(unsorted);
    else expect(total).toBe(unsorted);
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

/** Selects the first card of Unsorted and adds it to Swiss from the selection bar. */
async function addFirstToSwiss(page: Page): Promise<void> {
  await openStory(page, "app-views--unsorted-open");
  await settle(page);
  const before = (await shown(page)).total;
  const first = await card(page, 0).getAttribute("aria-label");
  await card(page, 0).click();
  const bar = page.getByRole("toolbar", { name: "Selection" });
  await bar.getByRole("button", { name: "Add to collection" }).click();
  await page.getByRole("menuitem", { name: "Swiss" }).click();
  await expect(page.getByText("Added 1 item to Swiss")).toBeVisible();
  await expect.poll(async () => (await shown(page)).total).toBe(before - 1);
  await expect(card(page, 0)).not.toHaveAttribute("aria-label", first ?? "");
}

test("a card added to a collection from the selection bar leaves Unsorted", async ({ page }) => {
  await addFirstToSwiss(page);
});

test("after the card leaves, focus is not lost to the page body", async ({ page }) => {
  // KNOWN, and the same in Inbox on main: the card leaves the view, the selection empties and the
  // bar closes while focus is in its menu, so the menu hands focus back to an inert button. The
  // fix belongs to SelectionBar.tsx, outside this lane.
  test.fail();
  await addFirstToSwiss(page);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.locator(".sq-shell-selection")).toHaveAttribute("inert", "");
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

test("the rail's rows by keyboard, in order, with their names", async ({ page, browserName }) => {
  await openStory(page, "app-views--unsorted-open");
  await settle(page);
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  const views = page.getByRole("navigation", { name: "Library views" });
  await views.getByRole("link", { name: "All", exact: true }).focus();
  const names: string[] = [];
  for (let i = 0; i < 12; i++) {
    names.push(await focusedName(page));
    await page.keyboard.press(tab);
  }
  expect(names).toEqual([
    "All",
    "Inbox, 38",
    "Unsorted",
    "Rediscover",
    "Typography",
    "Motion",
    "Interiors",
    "Posters",
    "Swiss",
    "Colour studies",
    "Hidden",
    "Trash",
  ]);
  for (const name of ["Unsorted", "Hidden", "Trash"]) {
    const link = views.getByRole("link", { name, exact: true });
    await expect(link).toHaveAccessibleName(name);
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(link).toHaveAttribute("aria-current", "page");
  }
});
