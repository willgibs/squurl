import { expect, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A name a person gave, in a row that cuts it: what is cut is its end, also where it is written from
// right to left. The row stays an English one, so a name that fits stands at its left as any other.

const ROWS: [story: string, row: string][] = [
  ["ui-command-palette--results", ".sq-palette-title"],
  ["app-collections--board", ".sq-rail-label"],
  ["app-collections--board", ".sq-collection-title"],
  ["app-collections--board", ".sq-collection-parent"],
  ["app-collections--opened-parent", ".sq-shell-head-link-name"],
  ["app-collections--item-menu-picture", ".sq-shell-tag-token-text"],
  ["app-saves-here--long-and-nested", ".sq-shell-rail-name"],
  ["app-hidden-collections--one", ".sq-hidden-shelf-name"],
  ["app-boards--page", ".sq-board-card-name"],
  ["app-boards--open-mac", ".sq-board-name-words"],
  ["app-boards--used-in", ".sq-shell-chip-text"],
  ["canvas-board--left-alone", ".sq-board__title-words"],
  ["app-focused-view-video--playing", ".sq-inspector-file"],
  ["app-rediscover--gone-on", ".sq-rediscover-name"],
  ["app-from-any-app--opened", ".sq-any-what"],
  ["app-sort--many-collections", ".sq-sort-offer-name"],
];
const HEBREW = "כרזות ישנות מתל אביב ומירושלים ";

for (const [story, row] of ROWS)
  test(`${row} keeps the first words of a long name`, async ({ page }) => {
    await openStory(page, story);
    const name = page.locator(`${row}:visible`).first();
    await expect(name).toBeVisible();
    const seen = await name.evaluate((el, hebrew) => {
      const letter = (at: number) => {
        const range = document.createRange();
        const text = el.firstChild as Text;
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        const [r, box] = [range.getBoundingClientRect(), el.getBoundingClientRect()];
        return {
          // WebKit leaves a letter that is cut no width, Chromium its place outside.
          isIn: r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1,
          fromLeft: Math.round(r.left - box.left),
        };
      };
      el.textContent = hebrew.repeat(12);
      const long = { first: letter(0).isIn, last: letter(hebrew.length * 12 - 2).isIn };
      el.textContent = "אב";
      return { long, short: letter(1).fromLeft };
    }, HEBREW);
    expect(seen.long).toEqual({ first: true, last: false });
    // The second letter of two is the one at the left.
    const pad = await name.evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingLeft));
    expect(Math.abs(seen.short - pad)).toBeLessThanOrEqual(1);
  });
