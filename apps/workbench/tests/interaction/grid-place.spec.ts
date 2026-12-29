import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Lane GS1: the grid keeps its place. A card size change leaves a grid at its top at its top, and
// otherwise keeps the card first in view where it was; new saves show at the top of a grid at its
// top and wait above a grid scrolled down. On the mock core; the pictures walk checks the same on
// the real one (ShellPicturesPage: the seeding and the card size states).

// Every step waits on a condition; these limits only bound a hang on a loaded machine.
test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
// Wide enough that each size gives the grid its own number of columns.
test.use({ viewport: { width: 1280, height: 800 } });

const STORY = "app-shell--playground";

test.beforeEach(async ({ page }) => {
  await openStory(page, STORY);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await page.waitForFunction(() => (window.__squurlShell?.grid?.controller.total ?? 0) > 0);
});

/** The grid's scroll, and the card first in view (the lowest index on screen) with its y. */
const place = (page: Page) =>
  page.evaluate(() => {
    const c = window.__squurlShell?.grid?.controller;
    if (!c) throw new Error("no grid");
    let first = -1;
    for (const i of c.visible) {
      const r = c.viewportRect(i);
      if (!r || r.y + r.h <= c.box.top || r.y >= c.box.top + c.viewportH) continue;
      if (first < 0 || i < first) first = i;
    }
    return {
      top: c.scrollTop,
      dom: c.scroller?.scrollTop ?? -1,
      id: first >= 0 ? String(c.rows.idAt(first)) : "",
      y: first >= 0 ? (c.viewportRect(first)?.y ?? 0) : 0,
      columns: c.layout.cols,
      focus: c.focusIdx,
      total: c.total,
    };
  });

/** Where the card with this id is on screen now. */
const yOf = (page: Page, id: string) =>
  page.evaluate((at) => {
    const c = window.__squurlShell?.grid?.controller;
    const i = c ? c.rows.rows.findIndex((row) => String(row[0]) === at) : -1;
    return c && i >= 0 ? (c.viewportRect(i)?.y ?? null) : null;
  }, id);

/** Waits until no card is in flight and the scroller is where the grid put it. */
const still = (page: Page) =>
  page.waitForFunction(() => {
    const c = window.__squurlShell?.grid?.controller;
    return !!c && !c.animating && c.scroller?.scrollTop === c.scrollTop;
  });

async function scrollGrid(page: Page, top: number): Promise<void> {
  await page.evaluate((t) => {
    const s = window.__squurlShell?.grid?.controller.scroller;
    if (s) s.scrollTop = t;
  }, top);
  await page.waitForFunction((t) => window.__squurlShell?.grid?.controller.scrollTop === t, top);
}

async function choose(page: Page, size: string): Promise<void> {
  const before = (await place(page)).columns;
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitemradio", { name: size }).click();
  await expect(page.getByRole("menu")).toBeHidden();
  await expect.poll(async () => (await place(page)).columns).not.toBe(before);
  await still(page);
}

test("a card size change keeps a grid at its top there, and else the first card in view", async ({
  page,
}) => {
  // A card left focused below the first row once pulled a grid at its top down to wherever that
  // card went (the pictures walk, 720 Dark: 327 px).
  const card = await page.evaluate(() => {
    const c = window.__squurlShell?.grid?.controller;
    if (!c) throw new Error("no grid");
    const first = c.viewportRect(0);
    for (const i of c.visible) {
      const r = c.viewportRect(i);
      if (!r || !first || r.y <= first.y + 10 || r.y + r.h > c.box.top + c.viewportH) continue;
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    }
    throw new Error("no card below the first row");
  });
  await page.mouse.click(card.x, card.y);
  await page.keyboard.press("Escape"); // the selection goes; the focus stays
  await expect.poll(async () => (await place(page)).focus).toBeGreaterThan(0);
  await still(page);

  await choose(page, "Large");
  expect(await place(page)).toMatchObject({ top: 0, dom: 0 });
  await choose(page, "Medium");
  expect(await place(page)).toMatchObject({ top: 0, dom: 0 });

  // Scrolled down: the card first in view stays first in view, where it was.
  await scrollGrid(page, 500);
  for (const size of ["Large", "Medium"]) {
    const before = await place(page);
    await choose(page, size);
    const y = await yOf(page, before.id);
    expect(y).not.toBeNull();
    expect(Math.abs((y as number) - before.y)).toBeLessThanOrEqual(2);
    expect((await place(page)).top).toBeGreaterThan(0);
  }
});

test("cards of text above, which change their height with the size, do not carry another card into its place", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 820 });
  // Short and long ones between the pictures: a short one is as tall as the card size says.
  const added = await page.evaluate(async () => {
    const inputs = Array.from({ length: 24 }, (_, i) => ({
      kind: "note" as const,
      text: i % 3 ? `Note ${i}` : `Note ${i}. ${"A longer line about the paper. ".repeat(6)}`,
    }));
    return (await window.__shellMock?.agent.call("items.add", { inputs }))?.outcomes.length;
  });
  expect(added).toBe(24);
  await expect.poll(async () => (await place(page)).total).toBeGreaterThan(added ?? 0);
  await still(page);
  const moved: string[] = [];
  for (const top of [300, 420, 540, 660, 780, 900]) {
    for (const size of ["Large", "Small"]) {
      await scrollGrid(page, top);
      await still(page);
      const before = await place(page);
      await choose(page, size);
      const by = ((await yOf(page, before.id)) ?? Number.NaN) - before.y;
      if (!(Math.abs(by) <= 2)) moved.push(`${size} at ${top}: ${Math.round(by)} px`);
      await choose(page, "Medium");
    }
  }
  expect(moved).toEqual([]);
});

test("new saves show at the top of a grid at its top, and wait above a grid scrolled down", async ({
  page,
}) => {
  // Several at once, as a batch from the extension or an agent arrives: enough to push the old
  // first card below the first row, which once moved a grid at its top down by as much.
  const waiting = () => page.evaluate(() => window.__squurlShell?.grid?.controller.waiting ?? -1);
  const add = async (word: string) => {
    const ids = await page.evaluate(async (w) => {
      const r = await window.__shellMock?.agent.call("items.add", {
        inputs: Array.from({ length: 8 }, (_, i) => ({ kind: "note" as const, text: `${w} ${i}` })),
      });
      return (r?.outcomes ?? []).map((o) => ("id" in o ? String(o.id) : ""));
    }, word);
    expect(ids).toHaveLength(8);
    return ids;
  };

  const { total } = await place(page);
  const shown = await add("arrives at the top");
  await expect.poll(async () => (await place(page)).total).toBe(total + 8);
  await still(page);
  const top = await place(page);
  expect(top).toMatchObject({ top: 0, dom: 0 });
  expect(shown).toContain(top.id);

  await scrollGrid(page, 500);
  /** Every card in view, and where it stands. */
  const inView = () =>
    page.evaluate(() => {
      const c = window.__squurlShell?.grid?.controller;
      return c?.visible.map((i) => [String(c.rows.idAt(i)), c.viewportRect(i)]);
    });
  const before = await inView();
  const later = await add("arrives while scrolled down");
  await expect.poll(waiting).toBe(8);
  await still(page);
  expect(await inView()).toEqual(before);
  expect(await place(page)).toMatchObject({ top: 500, total: total + 8 });
  // Back at the top they come in.
  await scrollGrid(page, 0);
  await expect.poll(async () => (await place(page)).total).toBe(total + 16);
  expect(await waiting()).toBe(0);
  expect(later).toContain((await place(page)).id);
});

test("while pictures are read in, the grid reads those saves and no page, and nothing jumps", async ({
  page,
}) => {
  await openStory(page, "app-capture--playground");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await page.waitForFunction(() => (window.__squurlShell?.grid?.controller.total ?? 0) > 0);
  await scrollGrid(page, 500);
  const idx = await page.evaluate(() => {
    const c = window.__squurlShell?.grid?.controller;
    const whole = c?.visible.find((i) => {
      const r = c.viewportRect(i);
      return r && r.y > c.box.top + 120 && r.y + r.h < c.box.top + c.viewportH - 120;
    });
    if (whole === undefined) throw new Error("no card is whole on screen");
    return whole;
  });
  const card = page.locator(`.sq-grid [role='option'][data-idx='${idx}']`);
  await card.click();
  await expect(card).toHaveAttribute("aria-selected", "true");
  await still(page);
  const before = await place(page);
  const id = await page.evaluate(
    (i) => String(window.__squurlShell?.grid?.controller.rows.idAt(i)),
    idx,
  );
  const y = (await yOf(page, id)) ?? 0;
  const asked = await page.evaluate(async () => {
    const mock = window.__captureMock;
    const c = window.__squurlShell?.grid?.controller;
    if (!mock || !c) throw new Error("no mock");
    // The grid's own pages; the counts and the collections' pictures ask for a few rows at most.
    let pages = 0;
    const call = mock.client.call as (...args: unknown[]) => Promise<unknown>;
    mock.client.call = ((command: string, params?: { limit?: number }, ...rest: unknown[]) => {
      if (command === "items.query" && (params?.limit ?? 0) > 100) pages++;
      return call(command, params, ...rest);
    }) as typeof mock.client.call;
    // Three seconds of an import: a color for one far below, one on screen and one above, whose
    // size comes with it.
    const ids = c.rows.rows.map((row) => row[0]);
    const seen = [...c.visible];
    for (let i = 0; i < 12; i++) {
      const at = [ids.length - 1 - i, seen[i % seen.length] ?? 0, i % 4];
      const named = at.map((idx) => ids[idx] as (typeof ids)[number]);
      for (const [k, id] of named.entries()) {
        const row = mock.library.tables.item.get(id as never);
        if (row)
          Object.assign(row, { color: 0x102030 + i }, k === 2 ? { height: 400 + 40 * i } : {});
      }
      mock.library.mediaReady(named as never, ["thumbnail"]);
      await new Promise((r) => setTimeout(r, 250));
    }
    mock.client.call = call as typeof mock.client.call;
    return pages;
  });
  expect(asked).toBe(0);
  await still(page);
  // The card in hand is where it was, chosen and focused, though what is above it grew.
  const after = await place(page);
  expect(after.total).toBe(before.total);
  expect(after.focus).toBe(idx);
  expect(await yOf(page, id)).toBeCloseTo(y, 0);
  await expect(card).toHaveAttribute("aria-selected", "true");
  await expect(card).toBeFocused();
  await expect(page.locator(".sq-grid [aria-selected='true']")).toHaveCount(1);
  // Every row is as the core has it.
  const differ = await page.evaluate(async () => {
    const rows = (await window.__captureMock?.client.call("items.query", { limit: 2000 }))?.rows;
    const shown = window.__squurlShell?.grid?.controller.rows.rows ?? [];
    return rows?.filter((r, i) => String(r) !== String(shown[i]?.slice(0, 4))).length;
  });
  expect(differ).toBe(0);
});

test("words typed into the search show their results from the first row, and clearing them brings the chosen picture back", async ({
  page,
}) => {
  // Enough saves with one word that the results scroll, and as many without it before them.
  const before = (await place(page)).total;
  await page.evaluate(async () => {
    for (const word of ["cedar", "willow"]) {
      const inputs = Array.from({ length: 80 }, (_, i) => ({
        kind: "note" as const,
        text: `${word} ${i}`,
      }));
      await window.__shellMock?.agent.call("items.add", { inputs });
    }
  });
  const total = before + 160;
  const loaded = (count: number) =>
    page.waitForFunction((n) => {
      const c = window.__squurlShell?.grid?.controller;
      return !!c && c.total === n && c.rows.count === n;
    }, count);
  await loaded(total);
  await still(page);
  const field = page.getByRole("searchbox", { name: "Search the library" });
  const search = async (words: string, count: number) => {
    await field.fill(words);
    await loaded(count);
    await still(page);
  };

  // One the search finds, far down in the library and among the results.
  const idx = await page.evaluate(() => {
    const c = window.__squurlShell?.grid?.controller;
    const i = c ? c.rows.count - 60 : -1;
    c?.scrollToIndex(i, "center");
    return i;
  });
  const card = page.locator(`.sq-grid [role='option'][data-idx='${idx}']`);
  await card.click();
  await expect(card).toHaveAttribute("aria-selected", "true");
  await still(page);
  const id = await page.evaluate(
    (i) => String(window.__squurlShell?.grid?.controller.rows.idAt(i)),
    idx,
  );
  const inView = async () => {
    const y = await yOf(page, id);
    return y !== null && y > 0 && y < 800;
  };
  expect((await place(page)).top).toBeGreaterThan(500);
  expect(await inView()).toBe(true);

  await search("cedar", 80);
  expect(await place(page)).toMatchObject({ top: 0, dom: 0 });
  expect(await inView()).toBe(false);

  await search("", total);
  expect(await inView()).toBe(true);
  await expect(field).toBeFocused();

  // With nothing chosen, from as far down.
  await page.evaluate(() => window.__squurlShell?.grid?.controller.setFocus(-1));
  await scrollGrid(page, 2000);
  await search("cedar", 80);
  expect(await place(page)).toMatchObject({ top: 0, dom: 0 });
});
