import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// By Color stands beside Newest First and Oldest First: one order for the whole window, kept, and
// good for every view. Changing to it moves the cards to their places; a save that arrives takes
// its own without moving what one looks at.

const view = (page: Page) => page.getByRole("button", { name: "View", exact: true });
/** Opens the View menu. One that is still closing holds the same rows, so the button says when. */
async function openView(page: Page): Promise<void> {
  await view(page).click();
  await expect(view(page)).toHaveAttribute("aria-expanded", "true");
}
const orders = (page: Page) =>
  page.locator(".sq-shell-view-menu [role='group']").first().getByRole("menuitemradio");
const order = (page: Page, name: string) =>
  page.locator(".sq-shell-view-menu").getByRole("menuitemradio", { name, exact: true });
async function choose(page: Page, name: string): Promise<void> {
  await openView(page);
  await order(page, name).click();
}
const stored = (page: Page) =>
  page.evaluate(() => window.__storyPreferencesKept?.initial["library.order"] ?? null);

/** The grid's rows, and the core's own answer to the same question. */
const ids = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return ctl ? Array.from({ length: ctl.rows.count }, (_, i) => String(ctl.rows.idAt(i))) : [];
  });
const answer = (page: Page, sort: string, filter: object = {}) =>
  page.evaluate(
    async ([sort, filter]) => {
      const client = window.__byColor?.client;
      const r = await client?.call("items.query", { sort: sort as never, filter: filter as never });
      return (r?.rows ?? []).map((row) => String(row[0]));
    },
    [sort, filter] as const,
  );
/** Where a card is on screen, or null when it is not mounted. */
const top = (page: Page, id: string) =>
  page.evaluate((id) => {
    const grid = window.__squurlShell?.grid;
    return grid?.rectOf(id as never)?.y ?? null;
  }, id);
const scrolled = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.scrollTop ?? -1);
const still = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller.animating))
    .toBe(false);

test("By Color is the window's third order, kept, in the library, a collection and a search", async ({
  page,
}) => {
  await openStory(page, "app-by-color--newest");
  await openView(page);
  await expect(orders(page)).toHaveText(["Newest First", "Oldest First", "By Color"]);
  await order(page, "By Color").click();
  const byColor = await answer(page, "by_color");
  expect(byColor).not.toEqual(await answer(page, "newest"));
  await expect.poll(() => ids(page)).toEqual(byColor);
  expect(await stored(page)).toBe('"by_color"');
  await openView(page);
  await expect(order(page, "By Color")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveAttribute("aria-expanded", "false");

  // A collection opens in it.
  const id = await page.evaluate(async () => {
    const r = await window.__byColor?.client.call("collections.list", {});
    return r?.collections.find((c) => c.name === "Posters")?.id ?? "";
  });
  await page.locator(".sq-shell-rail-list").getByText("Posters", { exact: true }).click();
  const inside = await answer(page, "by_color", { collectionIds: [id] });
  expect(inside.length).toBeGreaterThan(5);
  await expect.poll(() => ids(page)).toEqual(inside);

  // Words bring Best Match; By Color is there for them too and leaves the window's order alone.
  await page.locator("input[aria-label='Search this view']").fill("the");
  await expect
    .poll(() => ids(page))
    .toEqual(await answer(page, "best_match", { collectionIds: [id], text: "the" }));
  await choose(page, "By Color");
  await expect
    .poll(() => ids(page))
    .toEqual(await answer(page, "by_color", { collectionIds: [id], text: "the" }));
  expect(await stored(page)).toBe('"by_color"');
});

test("the cards travel to their places, and the page starts at the top", async ({ page }) => {
  await openStory(page, "app-by-color--newest");
  await page.evaluate(() => window.__squurlShell?.grid?.controller.scrollBy(900));
  await expect.poll(() => scrolled(page)).toBeGreaterThan(500);
  // From the change on, the grid never stands empty, and cards are seen on their way.
  await page.evaluate(() => {
    const w = window as unknown as { __seen: { least: number; moving: number } };
    w.__seen = { least: 1e9, moving: 0 };
    const look = () => {
      const ctl = window.__squurlShell?.grid?.controller;
      const cards = document.querySelectorAll(".sq-shell-grid [data-idx]").length;
      w.__seen.least = Math.min(w.__seen.least, cards);
      if (ctl?.animating) w.__seen.moving++;
      requestAnimationFrame(look);
    };
    look();
  });
  await choose(page, "By Color");
  await expect.poll(async () => (await ids(page))[0]).toBe((await answer(page, "by_color"))[0]);
  await still(page);
  expect(await scrolled(page)).toBe(0);
  const seen = await page.evaluate(
    () => (window as unknown as { __seen: { least: number; moving: number } }).__seen,
  );
  expect(seen.least).toBeGreaterThan(5);
  expect(seen.moving).toBeGreaterThan(0);
});

test("the picture one has chosen stays where it is, and the others gather round it", async ({
  page,
}) => {
  await openStory(page, "app-by-color--newest");
  const byColor = await answer(page, "by_color");
  // One from the middle of the new order, so that the page has to go to it.
  const id = await page.evaluate(
    (middle) => {
      const ctl = window.__squurlShell?.grid?.controller;
      const at = middle.map((m) => ctl?.rows.indexOf(m as never) ?? -1);
      const best = middle.find((_, i) => (at[i] ?? -1) >= 0 && (at[i] ?? 99) < 12);
      return best ?? "";
    },
    byColor.slice(60, 120),
  );
  expect(id).not.toBe("");
  await page.locator(`.sq-shell-grid [data-idx="${(await ids(page)).indexOf(id)}"]`).click();
  const before = await top(page, id);
  await choose(page, "By Color");
  await expect.poll(() => ids(page)).toEqual(byColor);
  await still(page);
  expect(Math.abs(((await top(page, id)) ?? 1e6) - (before ?? 0))).toBeLessThan(2);
});

test("under Reduce Motion the page is simply in the other order", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStory(page, "app-by-color--newest");
  await page.evaluate(() => {
    const w = window as unknown as { __moved: number };
    w.__moved = 0;
    const look = () => {
      if (window.__squurlShell?.grid?.controller.animating) w.__moved++;
      requestAnimationFrame(look);
    };
    look();
  });
  await choose(page, "By Color");
  await expect.poll(async () => (await ids(page))[0]).toBe((await answer(page, "by_color"))[0]);
  expect(await page.evaluate(() => (window as unknown as { __moved: number }).__moved)).toBe(0);
});

test("a picture that arrives takes its place, and what one looks at does not move", async ({
  page,
}) => {
  await openStory(page, "app-by-color--museum");
  await page.evaluate(() => window.__squurlShell?.grid?.controller.scrollBy(1600));
  await expect.poll(() => scrolled(page)).toBeGreaterThan(1000);
  const looked = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return String(ctl?.rows.idAt(ctl.firstOnScreen()));
  });
  const before = await top(page, looked);
  // Its palette is a red's, so its place is above what shows.
  const id = await page.evaluate(async () => {
    const crc = (bytes: Uint8Array) => {
      let c = ~0;
      for (const b of bytes) {
        c ^= b;
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
      return ~c >>> 0;
    };
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(data.length + 12);
      const v = new DataView(out.buffer);
      v.setUint32(0, data.length);
      out.set(new TextEncoder().encode(type), 4);
      out.set(data, 8);
      v.setUint32(data.length + 8, crc(out.subarray(4, data.length + 8)));
      return out;
    };
    const head = new Uint8Array(13);
    new DataView(head.buffer).setUint32(0, 40);
    new DataView(head.buffer).setUint32(4, 30);
    head.set([8, 2], 8);
    const text = new TextEncoder().encode("Squurl palette\0B3202A 1000");
    const parts = [
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", head),
      chunk("tEXt", text),
      chunk("IEND", new Uint8Array()),
    ];
    const base64 = btoa(parts.map((p) => String.fromCharCode(...p)).join(""));
    const r = await window.__byColor?.client.call("items.add", {
      inputs: [{ kind: "data", mime: "image/png", base64 }],
    });
    const [added] = r?.outcomes ?? [];
    return added && "id" in added ? String(added.id) : "";
  });
  await expect.poll(async () => (await ids(page)).includes(id)).toBe(true);
  await page.evaluate(() => window.__byColor?.library.finishAnalysis());
  await expect.poll(() => ids(page)).toEqual(await answer(page, "by_color"));
  expect((await ids(page)).indexOf(id)).toBeLessThan(60);
  await still(page);
  expect(Math.abs(((await top(page, looked)) ?? 1e6) - (before ?? 0))).toBeLessThan(2);
});
