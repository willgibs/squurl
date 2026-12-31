import { expect, type Page, test } from "@playwright/test";
import { atRest, openStory } from "../helpers/story.ts";

// A window tiled, zoomed or taken to full screen, and a sidebar that goes, change the page's size in
// one step. The first frame at the new size is laid out for it: nothing in it stands where the old
// size had it. Without motion, or what glides to its new place would hide the difference.

test.describe.configure({ timeout: 120_000 });
test.use({ viewport: { width: 1280, height: 800 } });

// What cannot be observed in the same frame any more is left to the next, and the page is told.
const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => {
    if (e.message.startsWith("ResizeObserver")) errors.push(e.message);
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
});
test.afterEach(() => expect(errors).toEqual([]));

type Boxes = Record<string, number[]>;
interface Seen {
  before: Boxes;
  first: Boxes;
  settled: Boxes;
}

/**
 * The boxes of what `what` names, before `change`, at the end of the first frame in which the page's
 * area has another size, and once nothing has moved for a while.
 */
async function seen(page: Page, what: string, change: () => Promise<void>) {
  await page.evaluate((what) => {
    const boxes = () => {
      const out: Boxes = {};
      document.querySelectorAll(what).forEach((el, i) => {
        const r = el.getBoundingClientRect();
        // Which cards and shelves are drawn ahead, out of sight, is the list's own business.
        const ahead = !el.matches(".sq-shell-like-end") && (r.bottom <= 0 || r.top >= innerHeight);
        if (r.width === 0 || ahead) return;
        const key = el.getAttribute("data-idx") ?? el.getAttribute("data-node") ?? String(i);
        out[key] = [r.x, r.y, r.width, r.height].map(Math.round);
      });
      return out;
    };
    const box = document.querySelector("main");
    if (!box) throw new Error("no page");
    const size = () => `${box.clientWidth} ${box.clientHeight}`;
    const was = size();
    const before = boxes();
    // What an observer changes is observed in turn, in rounds that go deeper into the page, all in
    // one frame. Rulers deeper than anything here pass it on, and the last has the frame's last word.
    const rulers = Array.from({ length: 60 }, () => document.createElement("div"));
    rulers.reduce((outer, inner) => outer.appendChild(inner) && inner, document.body);
    const [root, ...rounds] = [rulers[0], ...rulers.slice(-6)] as HTMLDivElement[];
    if (root) root.style.cssText = "position:fixed;top:0;left:0;height:1px;visibility:hidden";
    let live = true;
    let n = 0;
    const turn = (ruler?: HTMLElement) => {
      if (ruler) ruler.style.width = `${10 + (n++ % 2)}px`;
    };
    const tick = () => {
      turn(rounds[0]);
      if (live) requestAnimationFrame(tick);
    };
    tick();
    Object.assign(window, {
      __seen: new Promise<Seen>((done) => {
        const last = rounds.length - 1;
        const watch = new ResizeObserver((entries) => {
          const [round = last] = entries.map((e) => rounds.indexOf(e.target as HTMLDivElement));
          if (round < last) turn(rounds[round + 1]);
          if (round < last || size() === was) return;
          live = false;
          watch.disconnect();
          const first = boxes();
          let then = JSON.stringify(first);
          let still = 0;
          const settle = () => {
            const now = JSON.stringify(boxes());
            still = now === then ? still + 1 : 0;
            then = now;
            if (still < 30) requestAnimationFrame(settle);
            else {
              root?.remove();
              done({ before, first, settled: boxes() });
            }
          };
          requestAnimationFrame(settle);
        });
        for (const ruler of rounds) watch.observe(ruler);
      }),
    });
  }, what);
  await change();
  return page.evaluate(() => (window as unknown as { __seen: Promise<Seen> }).__seen);
}

/** Where the sidebar folds, too. */
const narrower = (page: Page) => () => page.setViewportSize({ width: 860, height: 1000 });
const wider = (page: Page) => () => page.setViewportSize({ width: 1600, height: 900 });
const frames = (page: Page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

function holds({ before, first, settled }: Seen) {
  expect(Object.keys(settled).length).toBeGreaterThan(0);
  // The change does move them: a frame that is right by doing nothing says nothing.
  expect(settled).not.toEqual(before);
  expect(first).toEqual(settled);
}

const CARDS = ".sq-grid-card";
const place = async (page: Page, name: string) => {
  await page.getByRole("navigation", { name: "Mode" }).getByRole("link", { name }).click();
};
const gridHere = (page: Page) =>
  page.waitForFunction(() => {
    const c = window.__squurlShell?.grid?.controller;
    return !!c && !c.loading && c.visible.length > 0;
  });

test("the grid has the columns of its new size", async ({ page }) => {
  await openStory(page, "app-shell--playground");
  await gridHere(page);
  holds(await seen(page, CARDS, narrower(page)));
  holds(await seen(page, CARDS, wider(page)));
});

test("so it has after other pages were open", async ({ page }) => {
  await openStory(page, "app-shell--playground");
  for (const name of ["Boards", "Collections"]) {
    await place(page, name);
    await expect(page.locator(CARDS)).toHaveCount(0);
    await place(page, "Library");
    await gridHere(page);
    holds(await seen(page, CARDS, narrower(page)));
    holds(await seen(page, CARDS, wider(page)));
  }
});

test("the cards glide to their new columns, whichever page was open before", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openStory(page, "app-shell--playground");
  await gridHere(page);
  const glides = async (change: () => Promise<void>) => {
    await page.evaluate(() => {
      const ctl = window.__squurlShell?.grid?.controller;
      const was = ctl?.layout.cols;
      Object.assign(window, {
        __glides: new Promise<boolean>((done) => {
          const look = () => {
            // Looked at in the frame after the one that has the new columns.
            if (ctl && ctl.layout.cols !== was) requestAnimationFrame(() => done(ctl.animating));
            else requestAnimationFrame(look);
          };
          look();
        }),
      });
    });
    await change();
    expect(
      await page.evaluate(() => (window as unknown as { __glides: Promise<boolean> }).__glides),
    ).toBe(true);
  };
  await glides(narrower(page));
  await place(page, "Boards");
  await expect(page.locator(CARDS)).toHaveCount(0);
  await place(page, "Library");
  await gridHere(page);
  await glides(wider(page));
});

test("a sidebar that goes and comes back leaves no frame behind", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openStory(page, "app-shell--playground");
  await gridHere(page);
  const press = (name: string) => () => page.getByRole("button", { name }).click();
  holds(await seen(page, CARDS, press("Hide Sidebar")));
  holds(await seen(page, CARDS, press("Show Sidebar")));
});

for (const story of ["app-reading--long-list", "app-rail-foot--place-and-reading"]) {
  test(`the reading note is folded in the frame in which it has to be (${story})`, async ({
    page,
  }) => {
    const height = (h: number) => page.setViewportSize({ width: 1100, height: h });
    await height(700);
    await openStory(page, story);
    const note = page.locator(".sq-shell-reading");
    await expect(note).not.toHaveAttribute("data-folded");
    // The least height at which it is whole hangs on how many lines its words take in this font.
    let whole = 700;
    for (let h = whole - 20; h >= 320; h -= 20) {
      await height(h);
      await frames(page);
      if ((await note.getAttribute("data-folded")) !== null) break;
      whole = h;
    }
    expect(whole).toBeGreaterThan(320);
    await height(whole);
    await expect(note).not.toHaveAttribute("data-folded");
    const what = ".sq-shell-rail-list, .sq-shell-reading";
    holds(await seen(page, what, () => height(whole - 20)));
    await expect(note).toHaveAttribute("data-folded");
    holds(await seen(page, what, () => height(whole)));
    await expect(note).not.toHaveAttribute("data-folded");
  });
}

for (const [name, story, what] of [
  ["the shelves of the Collections page", "app-collections--many", ".sq-shelf-picture"],
  ["the start's pictures", "app-first-launch--empty", ".sq-shell-start-picture"],
  ["what an almost empty library says at its foot", "app-first-days--five", ".sq-first-days"],
  ["the end of More Like This", "app-more-like-this--pending", ".sq-shell-like-end"],
  ["the search's chips", "app-color--chip", ".sq-shell-search-chip, .sq-search-clear"],
  ["the saves passed over in Sort", "app-sort--passed-over", ".sq-sort-card"],
  ["a link in the focused view", "app-inspector--link", ".sq-focus-page, .sq-shell-inspector"],
  ["an open board", "app-boards--open", ".sq-node, .sq-board__dots"],
] as const) {
  test(`the new size's first frame has ${name} in place`, async ({ page }) => {
    await openStory(page, story);
    await expect(page.locator(what).first()).toBeVisible();
    await atRest(page.locator(what).first());
    holds(await seen(page, what, narrower(page)));
    holds(await seen(page, what, wider(page)));
  });
}
