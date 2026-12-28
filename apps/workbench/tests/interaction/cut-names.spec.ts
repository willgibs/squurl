import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A deep folder's collection is called by its way ("Logos / Old / 2019"). Where that is cut, the way
// gives room first: four letters of it, or "…" alone, and only then the folder's own name.

/** What a person sees of each cut name in `within`. */
const seen = (page: Page, within: string) =>
  page.locator(`${within} .sq-cut-name`).evaluateAll((names) =>
    names.map((name) => {
      const [way, own] = [...name.children] as HTMLElement[];
      const text = way?.firstElementChild as HTMLElement;
      const box = way?.getBoundingClientRect() as DOMRect;
      const alone = text.getBoundingClientRect().top >= box.bottom - 1;
      const range = document.createRange();
      const node = document.createTreeWalker(text, NodeFilter.SHOW_TEXT).nextNode() as Text;
      const right = (n: number) => {
        range.setStart(node, n);
        range.setEnd(node, n + 1);
        return range.getBoundingClientRect().right;
      };
      const cut = !alone && text.scrollWidth > text.clientWidth;
      const slash = own?.getBoundingClientRect().left as number;
      return {
        whole: name.textContent,
        tip: (name as HTMLElement).title,
        alone,
        // The fourth letter stands before the "…", which is about a letter wide.
        four: !cut || right(3) < slash,
        ownCut: (own?.scrollWidth ?? 0) > (own?.clientWidth ?? 0),
        // From the end of what is drawn of the way to where the rest begins.
        apart: alone || cut ? slash - box.left : 0,
        room: box.width,
      };
    }),
  );

test("the way gives room before the folder's own name does", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, "app-collections--deep-names-many");
  const rail = await seen(page, ".sq-shell-rail");
  expect(rail.length).toBeGreaterThan(200);
  for (const name of rail) {
    expect(name.tip).toBe(name.whole);
    expect(name.four).toBe(true);
    if (name.ownCut) expect(name.alone).toBe(true);
    // Never farther than the way's own room, and closer by what the cut left empty.
    expect(name.apart).toBeLessThanOrEqual(name.room + 0.5);
  }
  expect(rail.some((name) => name.alone)).toBe(true);
  // To a screen reader the name is whole, and the "…" is not in it.
  await expect(
    page
      .getByRole("link", { name: "Logos / Round 2014 / Sent to the printer", exact: true })
      .first(),
  ).toBeAttached();
  // Where there is room for all of it nothing is cut.
  const shelves = await seen(page, ".sq-collection-title");
  expect(shelves.every((name) => !name.alone && !name.ownCut)).toBe(true);
});
