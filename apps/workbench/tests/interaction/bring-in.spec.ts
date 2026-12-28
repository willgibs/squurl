// Folders coming in, on a mock core that is told what lies in them (App/Bring in folders): the panel
// that asks, the line meanwhile, and the grid, which nothing moves under a person's eyes. The
// folders are given as the Mac's picker gives them; nothing of the system opens.
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const story = (name: string) => `app-bring-in-folders--${name}`;
const panel = (page: Page) => page.getByRole("dialog");
const line = (page: Page) => page.getByRole("region", { name: "Bringing in folders" });
const loaded = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.rows.count ?? 0);
const scrollTo = (page: Page, top: number) =>
  page.evaluate((to) => {
    const grid = document.querySelector(".sq-grid");
    if (grid) grid.scrollTop = to;
  }, top);
/** Where each card in view stands, to the pixel's fraction. */
const places = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    if (!ctl) return [];
    return ctl.visible.flatMap((i) => {
      const at = ctl.elementAt(i)?.getBoundingClientRect();
      return at && at.bottom > 100 && at.top < 700 ? [[ctl.rows.idAt(i), at.x, at.y]] : [];
    });
  });
/** The pointer then leaves the grid: a card under it stands 2 px higher, and only that. */
const bringIn = async (page: Page) => {
  await page.getByRole("button", { name: "Bring In", exact: true }).click();
  await page.mouse.move(2, 2);
};
const ENDS = { timeout: 20_000 };

test("Cancel leaves the library as it was, and nothing is told", async ({ page }) => {
  await openStory(page, story("asks"));
  const before = await loaded(page);
  await expect(panel(page)).toContainText("2,048 pictures and videos in 12 folders");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(line(page)).toHaveCount(0);
  expect(await loaded(page)).toBe(before);
});

test("Bring In fills the grid from the top, which then stands still, and Undo takes it back", async ({
  page,
}) => {
  await openStory(page, story("arriving"));
  const before = await loaded(page);
  await bringIn(page);
  await expect(line(page)).toContainText("Bringing in “Inspiration”");
  await expect.poll(() => loaded(page)).toBeGreaterThan(before);
  // The wave has come down.
  await expect(page.locator(".sq-grid[data-wave]")).toHaveCount(0);
  const top = await places(page);
  expect(top.length).toBeGreaterThan(4);
  await expect(line(page)).toContainText("are in your library", ENDS);
  await expect.poll(() => loaded(page)).toBe(before + 2048);
  expect(await places(page)).toEqual(top);
  await line(page).getByRole("button", { name: "Undo" }).click();
  await expect(line(page)).toContainText("is out of your library again");
  await expect.poll(() => loaded(page)).toBe(before);
});

test("what a person has scrolled to does not move, and the rest is there at the top", async ({
  page,
}) => {
  await openStory(page, story("arriving"));
  const before = await loaded(page);
  await scrollTo(page, 1700);
  await expect.poll(async () => (await places(page)).length).toBeGreaterThan(4);
  const seen = await places(page);
  await bringIn(page);
  await expect(line(page)).toContainText("are in your library", ENDS);
  expect(await places(page)).toEqual(seen);
  await scrollTo(page, 0);
  await expect.poll(() => loaded(page)).toBe(before + 2048);
});

test("a page left and come back to shows what waited above", async ({ page }) => {
  await openStory(page, story("arriving"));
  const before = await loaded(page);
  await scrollTo(page, 1700);
  await bringIn(page);
  await expect(line(page)).toContainText("are in your library", ENDS);
  expect(await loaded(page)).toBe(before);
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(page.locator(".sq-grid")).toHaveCount(0);
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect.poll(() => loaded(page)).toBe(before + 2048);
});

test("one save from elsewhere moves nothing a person looks at either", async ({ page }) => {
  await openStory(page, story("coming-in"));
  const before = await loaded(page);
  await scrollTo(page, 1700);
  await expect.poll(async () => (await places(page)).length).toBeGreaterThan(4);
  const seen = await places(page);
  const count = () => page.evaluate(() => window.__bringIn?.library.tables.item.size ?? 0);
  await page.evaluate(async () => {
    const agent = window.__bringIn?.other();
    await agent?.call("items.add", { inputs: [{ kind: "note", text: "From an agent" }] });
  });
  expect(await count()).toBe(before + 1);
  await expect
    .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller.waiting))
    .toBe(1);
  expect(await places(page)).toEqual(seen);
  await scrollTo(page, 0);
  await expect.poll(() => loaded(page)).toBe(before + 1);
});

test("Stop keeps what has come in", async ({ page }) => {
  await openStory(page, story("arriving"));
  await bringIn(page);
  await line(page).getByRole("button", { name: "Stop" }).click();
  await expect(line(page)).toContainText(/^Stopped/);
});

test("a name that was there already leads to its item", async ({ page }) => {
  await openStory(page, story("names-there"));
  const names = page.getByRole("dialog", { name: "In your library already" });
  await expect(names.getByRole("listitem")).toHaveCount(31);
  await names.getByRole("button").first().click();
  await expect(page.locator(".sq-grid-card[aria-selected='true']")).toHaveCount(1);
});

test("Bring In a Folder… asks for one, from the palette and so from the menu bar", async ({
  page,
}) => {
  await openStory(page, story("coming-in"));
  await page.evaluate(() => window.__bringIn?.library.give([{ path: "Lamps/1.jpg" }]));
  await page.evaluate(() => window.__bringIn?.give(["Lamps"]));
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("bring in");
  await page.getByRole("option", { name: "Bring In a Folder…" }).click();
  await expect(panel(page)).toContainText("Bring in “Lamps”?");
  // The one in the story is still on its way.
  await expect(panel(page)).toContainText("“Inspiration” is still coming in. This follows.");
});

test("an empty library offers a folder first", async ({ page }) => {
  await openStory(page, story("empty-library"));
  const ways = page.locator(".sq-shell-start-ways button");
  await expect(ways).toHaveText(["Bring In a Folder…", "Save from Your Browser"]);
});

test("the first pictures rise to their places in one movement, whatever else changes meanwhile", async ({
  page,
}) => {
  await openStory(page, story("empty-library"));
  await page.evaluate(() => {
    const it = window.__bringIn;
    it?.library.give(Array.from({ length: 300 }, (_, i) => ({ path: `Lamps/${i}.jpg` })));
    it?.give(["Lamps"]);
    if (it) it.library.moves.held = true;
  });
  await page.getByRole("button", { name: "Bring In a Folder…" }).click();
  await bringIn(page);
  // Every frame from the first part on: how fast the fastest card goes, how far the cards are from
  // where they come to rest, and what of the window has come.
  const film = await page.evaluate(async () => {
    const it = window.__bringIn;
    const seen: { t: number; ys: Map<string, number>; window: number; gone: boolean }[] = [];
    let changed = 0;
    // The page's own word for when they set out and when that is over: on a busy machine the first
    // frame of it comes a good while after the one, and the last a while before the other.
    const span: number[] = [];
    new MutationObserver(() => {
      const going = !!document.querySelector("[data-start-gone]");
      if (span.length === (going ? 0 : 1)) span.push(performance.now());
    }).observe(document.body, {
      attributes: true,
      attributeFilter: ["data-start-gone"],
      subtree: true,
    });
    it?.library.moves.step();
    const from = performance.now();
    while (performance.now() - from < 6000) {
      const t = await new Promise<number>((r) => requestAnimationFrame(r));
      const ctl = window.__squurlShell?.grid?.controller;
      const going = !!document.querySelector("[data-start-gone]");
      if (!ctl || (!going && seen.length === 0)) continue;
      const ys = new Map<string, number>();
      for (const i of ctl.visible) {
        const el = ctl.elementAt(i);
        if (el) ys.set(String(ctl.rows.idAt(i)), el.getBoundingClientRect().y);
      }
      const rail = document.querySelector(".sq-shell-rail");
      seen.push({ t, ys, window: rail ? Number(getComputedStyle(rail).opacity) : 0, gone: !going });
      // On its way: the next part of the move, and a note of the person's own, which shows at once.
      if (seen.length === 8 && it) {
        changed = t;
        it.library.moves.step();
        await it.client.call("items.add", { inputs: [{ kind: "note", text: "Meanwhile" }] });
      }
      if (!going && t - (seen[0]?.t ?? t) > 1600) break;
    }
    const rests = seen.findLast((f) => f.gone === false)?.ys ?? new Map<string, number>();
    let fastest = 0;
    let furthest = 0;
    for (const [n, f] of seen.entries()) {
      const was = seen[n - 1];
      if (!was || f.gone) continue;
      // A late frame may go further, by as much as it is late.
      const frames = Math.max(1, (f.t - was.t) / (1000 / 60));
      for (const [id, y] of f.ys) {
        const before = was.ys.get(id);
        if (before !== undefined) fastest = Math.max(fastest, Math.abs(y - before) / frames);
        furthest = Math.max(furthest, y - (rests.get(id) ?? y));
      }
    }
    const going = seen.filter((f) => !f.gone);
    return {
      changed: changed > 0,
      lasted: (span[1] ?? 0) - (span[0] ?? 0),
      furthest,
      fastest,
      // In the last frame before the start is gone, how much of the window is there.
      window: going.at(-1)?.window ?? 0,
      steps: going.slice(1).map((f, n) => f.window - (going[n]?.window ?? 0)),
    };
  });
  expect(film.changed).toBe(true);
  // They come from far, and all the way: nothing ends it before it is at rest.
  expect(film.furthest).toBeGreaterThan(200);
  expect(film.lasted).toBeGreaterThan(800);
  expect(film.fastest).toBeLessThan(60);
  expect(film.window).toBeGreaterThan(0.98);
  // What waited is there once they are in their places.
  await expect.poll(() => loaded(page)).toBeGreaterThan(100);
});

test("the sidebar says that pictures are read only once the line no longer does", async ({
  page,
}) => {
  await openStory(page, story("empty-library"));
  await page.evaluate(() => {
    const it = window.__bringIn;
    if (!it) return;
    it.library.give(Array.from({ length: 160 }, (_, i) => ({ path: `Lamps/${i}.jpg` })));
    it.give(["Lamps"]);
    // As the real core reads them: after they are in, and for a while.
    it.library.analysis.pendingCount = () => (it.library.tables.item.size > 0 ? 150 : 0);
  });
  await page.getByRole("button", { name: "Bring In a Folder…" }).click();
  await bringIn(page);
  await expect(line(page)).toContainText("Bringing in");
  await page.evaluate(() => {
    window.__bringIn?.library.moves.step();
    window.__bringIn?.library.moves.step();
  });
  await expect(line(page)).toContainText("are in your library", ENDS);
  const card = page.locator(".sq-shell-reading");
  await expect(line(page)).toContainText("Reading their colors…");
  await expect(card).toHaveCount(0);
  // The start still has the window here: a press on the line does not have it go, and the line with
  // it from under the pointer.
  await line(page).getByRole("button", { name: "Close" }).click();
  await expect(card).toBeVisible();
});

for (const motion of ["no-preference", "reduce"] as const)
  test(`someone who turns to another app as the pictures rise finds them all in their places (motion: ${motion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await openStory(page, story("empty-library"));
    await page.evaluate(() => {
      const it = window.__bringIn;
      if (!it) return;
      it.library.give(Array.from({ length: 300 }, (_, i) => ({ path: `Lamps/${i}.jpg` })));
      it.give(["Lamps"]);
    });
    await page.getByRole("button", { name: "Bring In a Folder…" }).click();
    await bringIn(page);
    await expect(line(page)).toContainText("Bringing in");
    // A page nobody sees gets no frames. The rest of the move comes in meanwhile.
    const away = await page.evaluate(async () => {
      const it = window.__bringIn;
      const ctl = () => window.__squurlShell?.grid?.controller;
      const frame = window.requestAnimationFrame;
      it?.library.moves.step();
      while (!document.querySelector("[data-start-gone]")) await new Promise((r) => frame(r));
      for (let n = 0; n < 6; n++) await new Promise((r) => frame(r));
      const asked: FrameRequestCallback[] = [];
      window.requestAnimationFrame = (run) => asked.push(run);
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      it?.library.moves.step();
      it?.library.moves.step();
      for (const end = Date.now() + 8000; Date.now() < end && ctl()?.rows.count !== 300; )
        await new Promise((r) => setTimeout(r, 50));
      const seen = {
        rows: ctl()?.rows.count,
        going: !!document.querySelector("[data-start-gone]"),
      };
      window.requestAnimationFrame = frame;
      Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
      for (const run of asked) frame(run);
      return seen;
    });
    expect(away).toEqual({ rows: 300, going: false });
    await expect(page.locator(".sq-shell-rail")).toBeVisible();
    const off = () =>
      page.evaluate(() => {
        const ctl = window.__squurlShell?.grid?.controller;
        const places = ctl?.visible.map((i) => {
          const at = ctl.elementAt(i)?.getBoundingClientRect();
          return at ? Math.abs(at.y - (ctl.viewportRect(i)?.y ?? 0)) : 1000;
        });
        return places?.length ? Math.round(Math.max(...places)) : -1;
      });
    await expect.poll(off).toBeLessThanOrEqual(2);
    expect(await off()).toBeGreaterThanOrEqual(0);
  });

test("Stop is heard while the start still has the window", async ({ page }) => {
  await openStory(page, story("empty-library"));
  await page.evaluate(() => {
    const it = window.__bringIn;
    if (!it) return;
    it.library.give(Array.from({ length: 300 }, (_, i) => ({ path: `Lamps/${i}.jpg` })));
    it.give(["Lamps"]);
  });
  await page.getByRole("button", { name: "Bring In a Folder…" }).click();
  // Their pictures do not come, so the start waits for them as long as it does.
  await page.route("**/*", (route) =>
    route.request().resourceType() === "image" ? undefined : route.continue(),
  );
  await bringIn(page);
  await expect(line(page)).toContainText("Bringing in");
  // The question has gone, and what lay behind it can be pressed.
  await expect(page.locator(".sq-scrim")).toHaveCount(0);
  await page.evaluate(() => window.__bringIn?.library.moves.step());
  await expect.poll(() => loaded(page)).toBeGreaterThan(0);
  const stop = await line(page).getByRole("button", { name: "Stop" }).boundingBox();
  if (!stop) throw new Error("no Stop");
  await page.mouse.move(stop.x + stop.width / 2, stop.y + stop.height / 2);
  await expect(page.locator(".sq-shell[data-start]")).toHaveCount(1);
  // As long as a hand's: what the press set off is drawn before it ends.
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  await expect(line(page)).toContainText(/^Stopped/);
});

for (const come of ["half of them", "none"] as const)
  test(`on a busy Mac the start stays for the first pictures, not for ever (there in time: ${come})`, async ({
    page,
  }) => {
    await openStory(page, story("empty-library"));
    await page.evaluate(() => {
      const it = window.__bringIn;
      if (!it) return;
      it.library.give(Array.from({ length: 100 }, (_, i) => ({ path: `Lamps/${i}.jpg` })));
      it.give(["Lamps"]);
    });
    await page.getByRole("button", { name: "Bring In a Folder…" }).click();
    const waiting: (() => Promise<void>)[] = [];
    await page.route("**/*", (route) => {
      if (route.request().resourceType() !== "image") return route.continue();
      waiting.push(() => route.continue());
    });
    await bringIn(page);
    await expect(line(page)).toBeVisible();
    await page.evaluate(() => window.__bringIn?.library.moves.step());
    await expect.poll(() => loaded(page)).toBeGreaterThan(0);
    // By the page's own clock: when the start began to wait, and when it goes.
    const gone = page.evaluate(async () => {
      const at = () => document.querySelector(".sq-shell")?.getAttribute("data-start-gone");
      const from = performance.now();
      while (at() == null) await new Promise(requestAnimationFrame);
      return performance.now() - from;
    });
    await page.waitForTimeout(3200);
    await expect(page.locator("[data-start-gone]")).toHaveCount(0);
    await expect(page.locator(".sq-shell[data-start]")).toHaveCount(1);
    expect(waiting.length).toBeGreaterThan(8);
    if (come === "none") {
      expect(await gone).toBeGreaterThan(5000);
      return;
    }
    // Some that are asked for lie below the window: of those in it, more than half.
    for (const go of waiting.slice(0, Math.ceil(waiting.length * 0.7))) await go();
    expect(await gone).toBeLessThan(5000);
  });

const tagsOf = (page: Page) =>
  page.evaluate(
    async () =>
      (await window.__bringIn?.client.call("tags.list", {}))?.tags.map((t) => t.name) ?? [],
  );
const box = (page: Page) =>
  page.getByRole("checkbox", { name: "Keep stars as tags, such as “5 stars”" });

test("an Eagle library says what it brings, and keeps its stars when it is asked to", async ({
  page,
}) => {
  await openStory(page, story("eagle-arriving"));
  await expect(panel(page)).toContainText("Bring in the Eagle library “Work”?");
  await expect(panel(page)).toContainText("4 pictures, with their tags and notes");
  await expect(panel(page)).toContainText("The folders become 4 collections.");
  await expect(panel(page)).toContainText("Left out: 1 in Eagle’s trash and 1 in a locked folder.");
  const all = "Stars, smart folders and comments on parts of a picture stay in Eagle.";
  const less = "Smart folders and comments on parts of a picture stay in Eagle.";
  await expect(page.getByText(all)).toBeVisible();
  await expect(box(page)).not.toBeChecked();
  const height = async () => (await panel(page).boundingBox())?.height;
  const before = await height();
  // By its words as well as by the box itself.
  await page.getByText("Keep stars as tags").click();
  await expect(box(page)).toBeChecked();
  await expect(page.getByText(less, { exact: true })).toBeVisible();
  await expect(page.getByText(all)).toBeHidden();
  expect(await height()).toBe(before);
  // Return answers from the box, as in the Mac's own panels.
  await box(page).press("Enter");
  await expect(line(page)).toContainText("4 pictures are in your library.", ENDS);
  expect(await tagsOf(page)).toEqual(expect.arrayContaining(["4 stars", "5 stars", "swiss"]));
  expect(await tagsOf(page)).not.toContain("secret");
  await line(page).getByRole("button", { name: "Undo" }).click();
  await expect(line(page)).toContainText("Your Eagle library was not touched.");
  expect(await tagsOf(page)).not.toContain("5 stars");
});

test("stars that nobody asked for make no tags", async ({ page }) => {
  await openStory(page, story("eagle-arriving"));
  await bringIn(page);
  await expect(line(page)).toContainText("4 pictures are in your library.", ENDS);
  expect(await tagsOf(page)).toContain("swiss");
  expect((await tagsOf(page)).filter((name) => /star/.test(name))).toEqual([]);
});

for (const [name, title] of [
  ["eagle-damaged", "“Work” could not be read"],
  ["eagle-in-cloud", "“Work” could not be read"],
  ["eagle-beside-folders", "Bring in “Work” by itself"],
  ["eagle-nothing", "Nothing to bring in from “Old”"],
  ["eagle-too-many", "“Archive” holds too many files"],
] as const)
  test(`${name}: says why, and has nothing to answer but OK`, async ({ page }) => {
    await openStory(page, story(name));
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await expect(panel(page).getByRole("button")).toHaveText(["OK"]);
    await expect(box(page)).toHaveCount(0);
  });

test("no box where there are no stars", async ({ page }) => {
  await openStory(page, story("eagle-asks-plain"));
  await expect(panel(page)).toContainText("640 pictures in 9 folders, with their tags, 1.9 GB.");
  await expect(panel(page).getByRole("checkbox")).toHaveCount(0);
});

// ----------------------------------------------------- over an empty library

const words = (page: Page) => page.locator(".sq-shell-start-words");
const seen = (page: Page) => words(page).evaluate((el) => Number(getComputedStyle(el).opacity));
/** Asks for a folder on the empty library. */
async function askThere(page: Page): Promise<void> {
  await openStory(page, story("empty-library"));
  await page.evaluate(() => {
    const it = window.__bringIn;
    it?.library.give(Array.from({ length: 300 }, (_, i) => ({ path: `Lamps/${i}.jpg` })));
    it?.give(["Lamps"]);
  });
  await page.getByRole("button", { name: "Bring In a Folder…" }).click();
  await expect(panel(page)).toBeVisible();
}

for (const motion of ["no-preference", "reduce"] as const)
  test(`the start's words make way for the question, and come back in their place (motion: ${motion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await askThere(page);
    const at = await words(page).boundingBox();
    await expect.poll(() => seen(page)).toBe(0);
    // The pictures under it stay.
    await expect(page.locator(".sq-shell-start-band")).toHaveCSS("opacity", "1");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => seen(page)).toBe(1);
    expect(await words(page).boundingBox()).toEqual(at);
    // As they stood, so they can be pressed again.
    await page.getByRole("button", { name: "Bring In a Folder…" }).click();
    await expect(panel(page)).toBeVisible();
  });

test("once folders come in the start's words stay away, also between the question and the first picture", async ({
  page,
}) => {
  await askThere(page);
  await expect.poll(() => seen(page)).toBe(0);
  await page.evaluate(() => {
    const most = { seen: 0 };
    Object.assign(window, { __most: most });
    const look = () => {
      const el = document.querySelector(".sq-shell-start-words");
      if (el) most.seen = Math.max(most.seen, Number(getComputedStyle(el).opacity));
      requestAnimationFrame(look);
    };
    look();
  });
  await bringIn(page);
  await expect(line(page)).toContainText("Bringing in");
  await page.waitForTimeout(600);
  await page.evaluate(() => window.__bringIn?.library.moves.step());
  await expect(page.locator(".sq-shell[data-start]")).toHaveCount(0, ENDS);
  expect(await page.evaluate(() => (window as { __most?: { seen: number } }).__most?.seen)).toBe(0);
});

test("the start's words make way for the palette", async ({ page }) => {
  await openStory(page, story("empty-library"));
  expect(await seen(page)).toBe(1);
  await page.keyboard.press("ControlOrMeta+k");
  await expect.poll(() => seen(page)).toBe(0);
  await page.keyboard.press("Escape");
  await expect.poll(() => seen(page)).toBe(1);
});
