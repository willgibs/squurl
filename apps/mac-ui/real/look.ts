// What the window shows, read from the page as a person would see it.

import { expect, type Locator, type Page } from "@playwright/test";
import type { ItemFilter, ItemID, ItemSort } from "@squurl/api/types";
import type { Rig } from "./rig.ts";

/** Another page of the window, by its address in the sidebar or among the sections of Settings. */
export const place = (page: Page, address: string): Locator =>
  page.locator(`a[href="#${address}"]`);

/** A card in the grid, by the name it is read out with. */
export const card = (page: Page, name: string): Locator =>
  page.getByRole("option", { name: new RegExp(`^${name}`) });

export const search = (page: Page): Locator => page.locator(".sq-search input");

/** The line at the window's foot that follows a folder on its way in, or out again. */
export const line = (page: Page): Locator => page.locator(".sq-move-line[data-open]");

/** The numbers in a text, in their order. */
export const numbers = (text: string | null): number[] =>
  [...(text ?? "").matchAll(/\d[\d,]*/g)].map(([n]) => Number(n.replaceAll(",", "")));

/** The saves in the open view, in their order. */
const inWindow = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const rows = window.__squurlShell?.grid?.controller.rows;
    return Array.from({ length: rows?.count ?? 0 }, (_, i) => String(rows?.idAt(i)));
  });

/**
 * Waits until the open view and the core's own answer to the same question are these saves, or this
 * many, in one order.
 */
export async function shows(
  { page, core }: Rig,
  these: readonly ItemID[] | number,
  filter: ItemFilter = {},
  sort: ItemSort = "newest",
): Promise<void> {
  const both = async () => {
    const window = await inWindow(page);
    const stored = (await core.call("items.query", { filter, sort })).rows.map(([id]) => id);
    if (typeof these !== "number") return { window, stored };
    return { window: window.length, stored: stored.length, alike: `${window}` === `${stored}` };
  };
  await expect
    .poll(both, "the window's saves and the core's")
    .toEqual({ window: these, stored: these, ...(typeof these === "number" && { alike: true }) });
}

/**
 * What can be seen on each card in the open view, in their order: `picture` once it is drawn, or its
 * words, without the space between them, or `nothing`.
 */
export const onCards = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const grid = window.__squurlShell?.grid?.controller;
    const seen = (el: Element) => el.checkVisibility({ opacityProperty: true });
    return Array.from({ length: grid?.rows.count ?? 0 }, (_, i) => {
      const card = grid?.elementAt(i);
      if (!card || !seen(card)) return "nothing";
      const drawn = [...card.querySelectorAll("img")].some(
        (img) => img.complete && img.naturalWidth > 0 && seen(img),
      );
      return drawn ? "picture" : (card.textContent ?? "").replace(/\s/g, "") || "nothing";
    });
  });

/** Waits until an element has stood where it is for a dozen frames, so that a pointer meets it. */
export async function atRest(target: Locator): Promise<void> {
  await target.evaluate(
    (el) =>
      new Promise<void>((rested) => {
        let was = "";
        let same = 0;
        const look = () => {
          const { x, y, width } = el.getBoundingClientRect();
          const at = `${x} ${y} ${width}`;
          same = at === was ? same + 1 : 0;
          was = at;
          if (same > 12) rested();
          else requestAnimationFrame(look);
        };
        look();
      }),
  );
}
