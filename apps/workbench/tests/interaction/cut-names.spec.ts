import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A deep folder's collection is called by its way ("Logos / Old / 2019"). Where that is cut, the way
// gives room first: four letters of it, or "…" alone, and only then the folder's own name.

/** What a person sees of each cut name in `within`. */
const seen = (page: Page, within: string) =>
  page.locator(`${within} .sq-cut-name`).evaluateAll((names) =>
    names.map((name) => {
      /** The letters that are drawn of a cut text: what comes before the edge, less its "…". */
      const shownOf = (el: HTMLElement) => {
        // Of cut text a range is no wider in WebKit than what is drawn, so it is measured on a canvas.
        const pen = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
        pen.font = getComputedStyle(el).font;
        const words = el.textContent ?? "";
        const edge = el.getBoundingClientRect().width - pen.measureText("…").width + 0.1;
        let n = 0;
        while (n < words.length && pen.measureText(words.slice(0, n + 1)).width <= edge) n += 1;
        return words.slice(0, n);
      };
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
        // Of the last folder that shows in a cut way: all that stands before the "…".
        last: cut ? (shownOf(text).split(" / ").at(-1) ?? "") : null,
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
  // "Logos / R… / Final" would say no more than "Logos / … / Final".
  const scraps = rail.filter(
    (n) => n.last && n.last.length < 4 && n.whole?.includes(` / ${n.last}`),
  );
  expect(scraps.map((n) => `${n.last} of ${n.whole}`)).toEqual([]);
  expect(rail.some((n) => n.last === "")).toBe(true);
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

test("what is typed in a picker is seen in every name it is found in", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, "app-collections--deep-names-many");
  await page
    .locator(".sq-shell-rail")
    .getByRole("link", { name: "Interiors", exact: true })
    .click();
  await page.getByRole("option").first().click();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Add to a Collection", exact: true }).click();
  const field = page.getByRole("combobox", { name: "Find a Collection" });
  for (const typed of ["2017", "round", "logo", "printer / f", "sent to", "wayf", "s"]) {
    await field.fill(typed);
    const names = page.getByRole("listbox", { name: "Collections" }).locator(".sq-cut-name");
    await expect(names.first()).toBeVisible();
    const all = await names.evaluateAll((els) =>
      els.map((el) => {
        const mark = el.querySelector("b") as HTMLElement;
        const [at, box] = [mark.getBoundingClientRect(), el.getBoundingClientRect()];
        const clip = (mark.parentElement as HTMLElement).getBoundingClientRect();
        return {
          name: el.textContent,
          tip: (el as HTMLElement).title,
          text: mark.textContent?.toLowerCase(),
          seen: at.left >= box.left - 0.5 && at.right <= Math.min(box.right, clip.right) + 0.5,
        };
      }),
    );
    expect(all.length).toBeGreaterThan(3);
    for (const one of all) {
      expect(one, typed).toMatchObject({ text: typed, seen: true });
      expect(one.name).toBe(one.tip);
    }
  }
});
