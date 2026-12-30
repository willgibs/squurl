import { expect, type Locator, type Page, test } from "@playwright/test";
import type { DetailPlace, ItemDetail } from "@squurl/api/types";
import { SPRING_MORPH, springEasing } from "@squurl/tokens";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// Details, the parts of the open picture somebody pointed at: their list beside it, the corners on
// it, going to one and back, and making, changing and removing one by the pointer and by the keys.

test.use({ viewport: { width: 1440, height: 900 } });

const STORY = "app-pointed--library";
const RISERS = "Risers, issue 12";
const RAIL = [0.74, 0.667] as const;

const view = (p: Page) => p.locator(".sq-morph[data-open]");
const picture = (p: Page) => p.locator(".sq-morph-image");
const rows = (p: Page) => p.locator(".sq-pointed-list li");
const crop = (p: Page, i: number) => rows(p).nth(i).locator(".sq-pointed-crop");
const field = (p: Page) => p.getByRole("textbox", { name: "Words for the detail" });
const frame = (p: Page) => p.locator(".sq-pointed-mark[data-hand]");
const words = (p: Page) => p.locator(".sq-pointed-words");
const announced = (p: Page) => p.locator("[data-announcer]");
const toast = (p: Page) => p.locator(".sq-toast");
const asking = (p: Page) => p.locator(".sq-pointed-asking");
const fit = (p: Page) => p.locator(".sq-focus-zoom .sq-focus-seg", { hasText: "Fit" });

/** The corners that show, by how clear they are. */
const shown = (p: Page) =>
  p
    .locator(".sq-pointed-mark")
    .evaluateAll((all) => all.map((m) => Number((m as HTMLElement).style.opacity)).filter(Boolean));

async function open(page: Page, title: string): Promise<void> {
  await openStory(page, STORY);
  await show(page, title);
}

async function show(page: Page, title: string): Promise<void> {
  const at = await page.evaluate((t) => {
    const grid = window.__squurlShell?.grid?.controller;
    const id = window.__pointed?.ids[t];
    const i = id && grid ? grid.rows.indexOf(id) : -1;
    grid?.setFocus(i);
    return i;
  }, title);
  const card = page.locator(`.sq-grid-card[data-idx='${at}']`);
  // Hidden while its picture is on its way back, it cannot take the focus.
  await expect(card).toBeVisible();
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(view(page)).toBeVisible();
  await still(page);
}

/** The picture has come to rest. */
async function still(page: Page): Promise<void> {
  await page.evaluate(() => Object.assign(window, { __at: undefined, __same: 0 }));
  await page.waitForFunction(() => {
    const w = window as unknown as { __at?: string; __same?: number };
    const el =
      document.querySelector(".sq-pdf[data-up] .sq-pdf-page[data-shown]") ??
      document.querySelector(".sq-morph-image");
    const r = el?.getBoundingClientRect();
    const at = `${r?.x} ${r?.y} ${r?.width}`;
    w.__same = w.__at === at ? (w.__same ?? 0) + 1 : 0;
    w.__at = at;
    return w.__same > 12;
  });
}

async function box(target: Locator) {
  const b = await target.boundingBox();
  if (!b) throw new Error("not there");
  return b;
}
const drawn = (page: Page) => box(picture(page));
/** A point of the picture as it lies in the window, on a whole pixel. */
async function point(page: Page, [x, y]: readonly [number, number]): Promise<[number, number]> {
  const b = await drawn(page);
  return [Math.round(b.x + x * b.width), Math.round(b.y + y * b.height)];
}
async function rest(page: Page, at: readonly [number, number]): Promise<[number, number]> {
  const [x, y] = await point(page, at);
  await page.mouse.move(x - 6, y);
  await page.mouse.move(x, y);
  return [x, y];
}
async function drag(
  page: Page,
  from: readonly [number, number],
  to: readonly [number, number],
): Promise<void> {
  const [ax, ay] = await point(page, from);
  const [bx, by] = await point(page, to);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 3 });
  await page.mouse.move(bx, by, { steps: 3 });
  await page.mouse.up();
}

/** The details as the core has them. */
const kept = (page: Page, title = RISERS): Promise<readonly ItemDetail[]> =>
  page.evaluate(async (t) => {
    const p = window.__pointed;
    if (!p) throw new Error("no library");
    const r = await p.client.call("items.get", { ids: [p.ids[t] as never] });
    return r.items[0]?.details ?? [];
  }, title);
const near = (place: DetailPlace | undefined, x: number, y: number, w: number, h: number) => {
  for (const [is, want] of [
    [place?.x, x],
    [place?.y, y],
    [place?.width, w],
    [place?.height, h],
  ] as const)
    expect(Math.abs((is ?? 9) - want), JSON.stringify(place)).toBeLessThan(0.004);
};

test("at rest the picture is alone, and the list has a crop and the words of each", async ({
  page,
}) => {
  await open(page, RISERS);
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).nth(1)).toContainText("One warm line against all that green");
  await expect(page.getByRole("list", { name: "Details" })).toBeVisible();
  expect(await shown(page)).toEqual([]);
  // Every crop shows all of its part, and all of them the one picture.
  const cuts = await page.locator(".sq-pointed-cut").evaluateAll((all) =>
    all.map((c) => {
      const img = c.querySelector("img") as HTMLImageElement;
      const [r, i] = [c.getBoundingClientRect(), img.getBoundingClientRect()];
      return {
        src: img.src,
        w: r.width,
        h: r.height,
        left: i.x - r.x,
        top: i.y - r.y,
        iw: i.width,
        ih: i.height,
      };
    }),
  );
  expect(new Set(cuts.map((c) => c.src)).size).toBe(1);
  const places = (await kept(page)).map((d) => d.place);
  cuts.forEach((c, i) => {
    const p = places[i] as DetailPlace;
    expect(c.w).toBe(72);
    expect(c.h).toBeGreaterThanOrEqual(40);
    expect(c.h).toBeLessThanOrEqual(72);
    expect(c.left + p.x * c.iw).toBeGreaterThanOrEqual(-0.5);
    expect(c.left + (p.x + p.width) * c.iw).toBeLessThanOrEqual(c.w + 0.5);
    expect(c.top + p.y * c.ih).toBeGreaterThanOrEqual(-0.5);
    expect(c.top + (p.y + p.height) * c.ih).toBeLessThanOrEqual(c.h + 0.5);
  });
});

test("the pointer on the picture brings the corners, the one under it lights its row", async ({
  page,
}) => {
  await open(page, RISERS);
  await rest(page, [0.05, 0.4]);
  await expect.poll(() => shown(page)).toEqual([0.72, 0.72, 0.72, 0.72]);
  await expect(rows(page).nth(1)).not.toHaveAttribute("data-lit");
  await rest(page, RAIL);
  await expect.poll(() => shown(page)).toEqual([0.72, 1, 0.72, 0.72]);
  await expect(rows(page).nth(1)).toHaveAttribute("data-lit");
  // Its row says its words.
  await expect(words(page)).toHaveCount(0);
  // They stand four px outside the part.
  const b = await drawn(page);
  const first = await box(page.locator(".sq-pointed-mark").nth(1).locator("i").first());
  expect(Math.abs(first.x - (b.x + 0.665 * b.width - 4))).toBeLessThan(0.6);
  expect(Math.abs(first.y - (b.y + 0.62 * b.height - 4))).toBeLessThan(0.6);
  // They recede with the controls, and leave with the pointer.
  await expect(page.locator(".sq-focus-controls[data-idle]")).toBeAttached();
  await expect.poll(() => shown(page)).toEqual([]);
  await rest(page, RAIL);
  await expect.poll(async () => (await shown(page)).length).toBe(4);
  await page.mouse.move(120, 500);
  await expect.poll(() => shown(page)).toEqual([]);
  // From the list it is that one alone.
  await rows(page).nth(2).hover();
  await expect.poll(() => shown(page)).toEqual([1]);
});

test("a press inside the corners goes there, the same press or Escape comes back", async ({
  page,
}) => {
  await open(page, RISERS);
  const before = await drawn(page);
  const [x, y] = await rest(page, RAIL);
  await page.mouse.click(x, y);
  await expect(crop(page, 1)).toHaveAttribute("aria-pressed", "true");
  await still(page);
  const there = await drawn(page);
  const room = 1440 - 304;
  const [w, h] = [0.15 * there.width, 0.095 * there.height];
  expect(Math.max(w / room, h / 900)).toBeGreaterThan(0.45);
  expect(Math.max(w / room, h / 900)).toBeLessThan(0.55);
  expect(there.width / 1846).toBeLessThan(2);
  expect(Math.abs(there.x + 0.74 * there.width - room / 2)).toBeLessThan(2);
  expect(Math.abs(there.y + 0.6675 * there.height - 450)).toBeLessThan(2);
  await expect(announced(page)).toHaveText("One warm line against all that green");
  // Pressed again where it now is.
  await page.mouse.move(room / 2, 450);
  await page.mouse.click(room / 2, 450);
  await still(page);
  expect(await drawn(page)).toEqual(before);
  await expect(crop(page, 1)).toHaveAttribute("aria-pressed", "false");

  // From the list, from one to the next, and back to where it all began.
  await crop(page, 0).click();
  await still(page);
  await crop(page, 2).click();
  await expect(crop(page, 0)).toHaveAttribute("aria-pressed", "false");
  await still(page);
  await page.keyboard.press("Escape");
  await still(page);
  expect(await drawn(page)).toEqual(before);
  await expect(view(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
});

test("back is the view before, also a closer one, and none once the person has moved on", async ({
  page,
}) => {
  await open(page, RISERS);
  await page.getByRole("button", { name: "100%", exact: true }).click();
  await still(page);
  const before = await drawn(page);
  await crop(page, 1).click();
  await still(page);
  await crop(page, 1).click();
  await still(page);
  expect(await drawn(page)).toEqual(before);
  await crop(page, 1).click();
  await still(page);
  await page.mouse.move(500, 500);
  await page.mouse.wheel(0, 120);
  await expect(crop(page, 1)).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(fit(page)).toHaveAttribute("aria-pressed", "true");
});

interface Drawn {
  /** The frame's own time, and that before and after the picture was read, ms. */
  t: number;
  before: number;
  after: number;
  w: number;
  /** The picture's left, top, right and bottom. */
  edges: number[];
  /** How far a corner is from where it belongs; and one that has come since the film began. */
  off: number;
  late: number;
}
/**
 * Films every frame: where the picture is, and its corners. WebKit's clock can go on while a frame is
 * read, and the picture with it. So it is read before and after each corner, which belongs between.
 * A frame that comes late, once a way has ended on the screen and not yet by the page's clock, is left
 * out: WebKit then answers with a place from early on the way.
 */
async function film(page: Page, of = ".sq-morph-image"): Promise<void> {
  await page.evaluate((of) => {
    const log: Drawn[] = [];
    Object.assign(window, { __film: log });
    const first = new Set(document.querySelectorAll(".sq-pointed-mark i"));
    const clock = () => Number(document.timeline.currentTime);
    const picture = () => document.querySelector(of)?.getBoundingClientRect() ?? new DOMRect();
    const outside = (v: number, a: number, b: number) =>
      Math.max(0, Math.min(a, b) - v, v - Math.max(a, b));
    const endedUntold = () =>
      [...document.querySelectorAll(`${of}, .sq-pointed-mark i`)]
        .flatMap((el) => el.getAnimations())
        .some((a) => {
          const end =
            Number(a.startTime ?? Number.NaN) + Number(a.effect?.getComputedTiming().endTime);
          return a.playState === "running" && performance.now() >= end;
        });
    const tick = () => {
      let before = performance.now();
      let t = clock();
      let r = picture();
      for (let i = 0; i < 20 && clock() !== t; i++)
        [before, t, r] = [performance.now(), clock(), picture()];
      const after = performance.now();
      const edges = [r.left, r.top, r.right, r.bottom];
      const now = { t, before, after, w: r.width, edges, off: 0, late: 0 };
      for (const i of document.querySelectorAll<HTMLElement>(".sq-pointed-mark i")) {
        if (Number(getComputedStyle(i.parentElement as Element).opacity) < 0.05) continue;
        const [x = 0, y = 0] = (i.dataset.ride ?? "").split(" ").map(Number);
        const at = Number(i.dataset.at);
        const was = picture();
        const c = i.getBoundingClientRect();
        const is = picture();
        const by = Math.max(
          outside(
            at === 0 || at === 3 ? c.left + 4 : c.right - 4,
            was.x + x * was.width,
            is.x + x * is.width,
          ),
          outside(at < 2 ? c.top + 4 : c.bottom - 4, was.y + y * was.height, is.y + y * is.height),
        );
        // The corners of another page come with it.
        if (first.has(i) || of !== ".sq-morph-image") now.off = Math.max(now.off, by);
        else now.late = Math.max(now.late, by);
      }
      if (!endedUntold()) log.push(now);
      requestAnimationFrame(tick);
    };
    tick();
  }, of);
}
const filmed = (page: Page) =>
  page.evaluate(() => (window as unknown as { __film: Drawn[] }).__film.splice(0));

/** The sizes it was seen at. One that is simply there has two, before and after; how many more a
 * glide has is up to how many frames the machine draws. */
const CUT = 2;
const sizes = (frames: readonly { w: number }[]) =>
  new Set(frames.map((f) => Math.round(f.w))).size;

/** The most of its way the spring goes in a ms. */
const FASTEST = (() => {
  const { at, duration } = springEasing(SPRING_MORPH);
  let most = 0;
  for (let t = 1; t <= duration; t++) most = Math.max(most, at(t) - at(t - 1));
  return most;
})();
/**
 * The picture's largest step from one frame to the next, as a share of the most the spring can go
 * between them: 1 at its fastest, and about 5 where a 60 Hz frame shows it simply there. Chromium
 * says where it was at the frame's time, WebKit where it is as it is read. `ends`: the places the way
 * can lead between.
 */
function step(frames: readonly Drawn[], ends: readonly number[][]): number {
  const all = [...ends, frames[0]?.edges ?? [], frames.at(-1)?.edges ?? []];
  let most = 0;
  for (const e of [0, 1, 2, 3]) {
    const at = all.map((edges) => edges[e] ?? 0);
    const way = Math.max(...at) - Math.min(...at);
    if (way < 20) continue;
    frames.forEach((f, i) => {
      const was = frames[i - 1];
      if (!was) return;
      const moved = Math.abs((f.edges[e] ?? 0) - (was.edges[e] ?? 0));
      const ms = Math.max(f.t - was.t, f.after - was.before);
      most = Math.max(most, moved / (FASTEST * (ms + 4) * way));
    });
  }
  return most;
}

test("it glides there with its corners, is turned round half way, and never jumps", async ({
  page,
}) => {
  await open(page, RISERS);
  const [x, y] = await rest(page, RAIL);
  await film(page);
  await page.mouse.click(x, y);
  await still(page);
  const there = await filmed(page);
  const widths = there.map((f) => f.w);
  // On its way it is seen at sizes between, each larger than the one before.
  expect(sizes(there)).toBeGreaterThan(CUT);
  widths.forEach((w, i) => {
    expect(w).toBeGreaterThanOrEqual((widths[i - 1] ?? 0) - 0.5);
  });
  expect(Math.max(...there.map((f) => f.off))).toBeLessThan(1);
  const ends = [there[0]?.edges ?? [], there.at(-1)?.edges ?? []];
  expect(step(there, ends)).toBeLessThan(1);

  await page.keyboard.press("Escape");
  // Pressed as soon as it is seen on its way: a second question would come too late on a busy Mac.
  await page.waitForFunction(() => {
    const w = document.querySelector(".sq-morph-image")?.getBoundingClientRect().width ?? 0;
    if (w >= 3000) return false;
    document.querySelectorAll<HTMLElement>(".sq-pointed-crop")[1]?.click();
    return true;
  });
  await still(page);
  const turned = await filmed(page);
  const all = turned.map((f) => f.w);
  const least = Math.min(...all);
  expect(least).toBeGreaterThan(650);
  // Down to where it was turned round and up again, with no step back in either.
  const at = all.indexOf(least);
  all.forEach((w, i) => {
    if (i > 0 && i <= at) expect(w).toBeLessThanOrEqual((all[i - 1] ?? 0) + 0.5);
    if (i > at) expect(w).toBeGreaterThanOrEqual((all[i - 1] ?? 0) - 0.5);
  });
  expect(Math.max(...turned.map((f) => f.off))).toBeLessThan(1);
  expect(step(turned, ends)).toBeLessThan(1);
});

/** A press on the second crop, and what comes once the picture has set out. */
async function setOut(page: Page): Promise<void> {
  await page.evaluate(() => document.querySelectorAll<HTMLElement>(".sq-pointed-crop")[1]?.click());
  await page.waitForFunction(() => {
    const w = document.querySelector(".sq-morph-image")?.getBoundingClientRect().width ?? 0;
    return w > 900;
  });
}
const arrivals = {
  "a detail of an agent's": async (page: Page) => {
    await page.evaluate(async () => {
      const p = window.__pointed;
      await p?.agent.call("details.add", {
        itemId: p.ids["Risers, issue 12"] as never,
        place: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 },
      });
    });
  },
  "the sharper picture": async (page: Page) => {
    await page.evaluate(() => (window as unknown as { __sharp(): void }).__sharp());
    await expect(picture(page)).toHaveAttribute("src", /sharp/);
  },
  "the room of the Inspector": (page: Page) => page.keyboard.press("ControlOrMeta+i"),
  "a way to another": (page: Page) =>
    page.evaluate(() => document.querySelectorAll<HTMLElement>(".sq-pointed-crop")[0]?.click()),
};
for (const [what, arrives] of Object.entries(arrivals)) {
  test(`what comes on the way makes no jump: ${what}`, async ({ page }) => {
    let sharp = () => {};
    const released = new Promise<void>((r) => {
      sharp = r;
    });
    await page.exposeFunction("__sharp", () => sharp());
    if (what === "the sharper picture") {
      await page.route("**/sharp.svg", async (route) => {
        await released;
        await route.fulfill({
          contentType: "image/svg+xml",
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="1846" height="2400"><rect width="1846" height="2400" fill="#1f5b3c"/></svg>`,
        });
      });
      await page.addInitScript((title) => {
        window.__pointedPictures = { [title]: { focus: "/sharp.svg" } };
      }, RISERS);
    }
    await open(page, RISERS);
    // The places the picture can be on its way to or from.
    const ends = [];
    for (const i of [0, 1]) {
      const b = await drawn(page);
      ends.push([b.x, b.y, b.x + b.width, b.y + b.height]);
      await crop(page, i).click();
      await still(page);
    }
    const b = await drawn(page);
    ends.push([b.x, b.y, b.x + b.width, b.y + b.height]);
    await page.keyboard.press("Escape");
    await still(page);
    await rest(page, [0.05, 0.4]);
    await film(page);
    await setOut(page);
    await arrives(page);
    await still(page);
    const seen = await filmed(page);
    expect(sizes(seen)).toBeGreaterThan(CUT);
    expect(step(seen, ends)).toBeLessThan(1);
    expect(Math.max(...seen.map((f) => f.off))).toBeLessThan(1);
    // One that joins takes the picture's clock, which WebKit tells in whole ms.
    expect(Math.max(...seen.map((f) => f.late))).toBeLessThan(FASTEST * 1.5 * 4100);
  });
}

test("a hand that takes the picture on its way goes on from where it is seen", async ({ page }) => {
  await open(page, RISERS);
  const fitted = await drawn(page);
  await crop(page, 1).click();
  await still(page);
  await page.mouse.move(500, 500);
  await film(page);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => {
    const w = document.querySelector(".sq-morph-image")?.getBoundingClientRect().width ?? 0;
    if (w > 2600) return false;
    document.querySelector(".sq-focus-stage")?.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: -8,
        ctrlKey: true,
        clientX: 500,
        clientY: 500,
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  });
  await still(page);
  const seen = await filmed(page);
  // It shows neither at the end it was on its way to nor at its start, which both would be a jump.
  const { x, y, width, height } = fitted;
  expect(step(seen, [[x, y, x + width, y + height]])).toBeLessThan(1);
  const end = seen.at(-1)?.w ?? 0;
  expect(end).toBeGreaterThan(1200);
  expect(end).toBeLessThan(3000);
});

test("with Reduce Motion it is there at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, RISERS);
  await film(page);
  await crop(page, 1).click();
  await still(page);
  const seen = new Set((await filmed(page)).map((f) => Math.round(f.w)));
  expect(seen.size).toBe(2);
  // The words beside it wait for nothing.
  await page.keyboard.press("Escape");
  await expect(fit(page)).toHaveAttribute("aria-pressed", "true");
});

test("a press that turns into a drag moves the picture, a double click zooms as ever", async ({
  page,
}) => {
  await open(page, RISERS);
  // Closer about the pointer, which stays on the spiral's middle.
  await rest(page, [0.46, 0.62]);
  await page.keyboard.press("ControlOrMeta+1");
  await still(page);
  const [x, y] = await rest(page, [0.46, 0.62]);
  await expect.poll(() => shown(page)).toContain(1);
  const before = await drawn(page);
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 60, { steps: 4 });
  await page.mouse.up();
  const after = await drawn(page);
  expect(Math.round(before.y - after.y)).toBe(60);
  await expect(crop(page, 3)).toHaveAttribute("aria-pressed", "false");

  await page.keyboard.press("Escape");
  await still(page);
  const at = await rest(page, RAIL);
  await page.mouse.dblclick(...at);
  await still(page);
  // 100%, and the point pressed is where it was.
  const b = await drawn(page);
  expect(Math.round(b.width)).toBe(1846);
  expect(Math.abs(b.x + 0.74 * b.width - at[0])).toBeLessThan(3);
  expect(Math.abs(b.y + 0.667 * b.height - at[1])).toBeLessThan(3);
  await expect(crop(page, 1)).toHaveAttribute("aria-pressed", "false");
  await page.mouse.dblclick(...at);
  await still(page);
  await expect(fit(page)).toHaveAttribute("aria-pressed", "true");
});

test("made by a drag, with its words: one change, no toast, and Undo takes it back", async ({
  page,
}) => {
  await open(page, RISERS);
  await page.getByRole("button", { name: "Add a Detail" }).click();
  await expect(asking(page)).toHaveText("Drag over a part of the pictureCancel");
  await expect(view(page)).toHaveAttribute("data-making");
  // The others are out of the way, a press on the ground closes nothing, and neither does a click.
  await rest(page, RAIL);
  expect(await shown(page)).toEqual([]);
  await page.mouse.click(120, 500);
  await page.mouse.click(...(await point(page, [0.5, 0.5])));
  await expect(asking(page)).toBeVisible();
  await expect(view(page)).toBeVisible();

  await drag(page, [0.03, 0.875], [0.3, 0.97]);
  await expect(field(page)).toBeFocused();
  await expect(frame(page)).toHaveCount(1);
  // Over the part, since it stands at the picture's foot.
  expect((await box(field(page))).y).toBeLessThan((await box(frame(page).locator("b"))).y);
  await page.keyboard.type("Comma as large as the word lets it be");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(5);
  await expect(frame(page)).toHaveCount(0);
  const made = (await kept(page)).at(-1);
  expect(made?.words).toBe("Comma as large as the word lets it be");
  near(made?.place, 0.03, 0.875, 0.27, 0.095);
  expect(made?.madeBy.clientKind).toBe("app");
  await expect(toast(page)).toHaveCount(0);
  // The view has the keys again.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rows(page)).toHaveCount(4);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(rows(page)).toHaveCount(5);
});

test("a press elsewhere keeps it without words, Escape drops it, past an edge it is cut", async ({
  page,
}) => {
  await open(page, "Plain poster");
  await page.getByRole("button", { name: "Add a Detail" }).click();
  // Begun on the ground beside the picture, and let go past its other corner.
  const b = await drawn(page);
  await page.mouse.move(b.x - 60, b.y + b.height * 0.9);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.4, b.y + b.height + 20, { steps: 4 });
  await page.mouse.up();
  await expect(field(page)).toBeFocused();
  await page.mouse.click(120, 400);
  await expect(rows(page)).toHaveCount(1);
  await expect(view(page)).toBeVisible();
  const [first] = await kept(page, "Plain poster");
  near(first?.place, 0, 0.9, 0.4, 0.1);
  expect(first?.words).toBeUndefined();

  await page.keyboard.press("d");
  await rest(page, [0.3, 0.3]);
  await drag(page, [0.5, 0.5], [0.7, 0.6]);
  await page.keyboard.type("Never mind");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveCount(0);
  await expect(frame(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a Detail" })).toBeVisible();
  await expect(view(page)).toBeVisible();
  expect(await kept(page, "Plain poster")).toHaveLength(1);

  // A press on another control keeps it, and does what it does.
  await page.getByRole("button", { name: "Add a Detail" }).click();
  await drag(page, [0.5, 0.5], [0.7, 0.6]);
  await page.keyboard.type("Kept on the way out");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(view(page)).toHaveCount(0);
  await expect
    .poll(async () => (await kept(page, "Plain poster")).map((d) => d.words))
    .toEqual([undefined, "Kept on the way out"]);
});

test("by the keys alone: the frame moves and grows, its place is said, then its words", async ({
  page,
}) => {
  await open(page, "Plain poster");
  await page.keyboard.press("d");
  await expect(frame(page)).toHaveCount(1);
  await expect(asking(page)).toContainText("Arrows move it");
  await expect(announced(page)).toContainText("a quarter wide");
  await expect(announced(page)).toContainText("in the middle");
  const on = await drawn(page);
  const edge = frame(page).locator("b");
  const start = await box(edge);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Alt+ArrowDown");
  const moved = await box(edge);
  expect(Math.round(moved.x - start.x)).toBe(12);
  expect(Math.round(moved.y - start.y)).toBe(1);
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+Alt+ArrowUp");
  const sized = await box(edge);
  expect(Math.round(sized.width - moved.width)).toBe(12);
  expect(Math.round(sized.height - moved.height)).toBe(-1);
  expect(Math.round(sized.x)).toBe(Math.round(moved.x));
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowUp");
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowLeft");
  await expect(announced(page)).toContainText("at the top left");
  // Another item is not gone to, nor is the view closed.
  await page.keyboard.press("Space");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("What the corner says");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(1);
  const [made] = await kept(page, "Plain poster");
  expect(made?.place).toMatchObject({ x: 0, y: 0 });
  expect(Math.abs((made?.place.width ?? 0) - (0.25 + 12 / on.width))).toBeLessThan(0.004);
  // The next key is the view's.
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
});

test("the pointer takes over from the keys, and the picture follows a frame that nears the edge", async ({
  page,
}) => {
  await open(page, "Plain poster");
  await rest(page, [0.2, 0.2]);
  await page.keyboard.press("d");
  await expect(frame(page)).toHaveCount(1);
  await rest(page, [0.25, 0.25]);
  await expect(frame(page)).toHaveCount(0);
  await expect(asking(page)).toContainText("Drag over a part of the picture");
  // An arrow brings it back.
  await page.keyboard.press("ArrowDown");
  await expect(frame(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(asking(page)).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+1");
  await still(page);
  const before = await drawn(page);
  await page.keyboard.press("d");
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowDown");
  const after = await drawn(page);
  expect(before.y - after.y).toBeGreaterThan(100);
  const f = await box(frame(page).locator("b"));
  expect(f.y + f.height).toBeLessThan(900);
});

test("while one is asked for the lens stays away, and the palette asks for one too", async ({
  page,
}) => {
  await open(page, RISERS);
  await page.getByRole("button", { name: "Add a Detail" }).click();
  await rest(page, [0.5, 0.5]);
  await page.keyboard.down("Alt");
  await rest(page, [0.55, 0.5]);
  await page.waitForTimeout(100);
  await expect(page.locator(".sq-pick:not([hidden])")).toHaveCount(0);
  await page.keyboard.up("Alt");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(asking(page)).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+k");
  await page.locator("[data-palette] input").fill("add detail");
  await page.keyboard.press("Enter");
  await expect(frame(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(view(page)).toBeVisible();
});

test("its words are changed where they stand, and its frame by its corners", async ({ page }) => {
  await open(page, RISERS);
  const said = rows(page).nth(1).getByRole("textbox");
  await said.click();
  await expect(said).toBeFocused();
  await said.fill("One warm line");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await kept(page))[1]?.words).toBe("One warm line");
  await expect(rows(page).nth(1)).toContainText("One warm line");
  await expect(toast(page)).toHaveCount(0);
  await said.click();
  await said.fill("Something else");
  await page.keyboard.press("Escape");
  await expect(said).toHaveValue("One warm line");
  await expect(view(page)).toBeVisible();
  // One without words offers them under the pointer.
  await rows(page).nth(3).getByRole("textbox").fill("The way down");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await kept(page))[3]?.words).toBe("The way down");

  await rows(page).nth(1).hover();
  await rows(page).nth(1).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Adjust Frame" }).click();
  await expect(asking(page)).toContainText("Drag the frame or its corners");
  await expect(frame(page)).toHaveCount(1);
  await drag(page, [0.815, 0.715], [0.9, 0.8]);
  await expect(frame(page)).toHaveCount(1);
  await page.mouse.click(120, 500);
  await expect(frame(page)).toHaveCount(0);
  await expect(view(page)).toBeVisible();
  await expect.poll(async () => (await kept(page))[1]?.place.width).toBeGreaterThan(0.2);
  near((await kept(page))[1]?.place, 0.665, 0.62, 0.235, 0.18);

  // Escape leaves it as it was; the arrows and Return change it too.
  await rows(page).nth(1).getByRole("button", { name: "More" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Adjust Frame" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(frame(page)).toHaveCount(1);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect(frame(page)).toHaveCount(0);
  near((await kept(page))[1]?.place, 0.665, 0.62, 0.235, 0.18);
});

test("a key pressed as the frame shows is the frame's, not the menu's that is still leaving", async ({
  page,
}) => {
  await open(page, RISERS);
  await rows(page).nth(1).getByRole("button", { name: "More" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Adjust Frame" })).toBeFocused();
  // The moment the frame is in the page, wherever the focus is by then.
  await page.evaluate(() => {
    const w = window as unknown as { __menus?: number; __top?: string[] };
    const top = () =>
      document.querySelector<HTMLElement>(".sq-pointed-mark[data-hand] i")?.style.top ?? "";
    const press = (key: string) =>
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    new MutationObserver((_, all) => {
      if (!document.querySelector(".sq-pointed-mark[data-hand]")) return;
      all.disconnect();
      w.__menus = document.querySelectorAll("[role='menu']").length;
      w.__top = [top()];
      press("ArrowUp");
      requestAnimationFrame(() => {
        w.__top?.push(top());
        press("Escape");
      });
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __top?: string[] }).__top?.length))
    .toBe(2);
  await expect(frame(page)).toHaveCount(0);
  const seen = await page.evaluate(() => {
    const w = window as unknown as { __menus: number; __top: string[] };
    return { menus: w.__menus, top: w.__top };
  });
  expect(seen.menus).toBe(1);
  expect(seen.top[1]).not.toBe(seen.top[0]);
  await expect(view(page)).toBeVisible();
});

test("the menu of a row shows under the pointer and for the keys, not where one was gone to", async ({
  page,
  browserName,
}) => {
  await open(page, RISERS);
  const more = rows(page).nth(1).getByRole("button", { name: "More" });
  await expect(more).toHaveCSS("opacity", "0");
  await rows(page).nth(1).hover();
  await expect(more).toHaveCSS("opacity", "1");
  await crop(page, 1).click();
  await still(page);
  await page.mouse.move(1300, 860);
  await expect(crop(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(more).toHaveCSS("opacity", "0");
  // On from the crop, which has the focus since the press: its words, and then the menu.
  await crop(page, 1).focus();
  await page.keyboard.press(tabKey(browserName));
  await page.keyboard.press(tabKey(browserName));
  await expect(more).toBeFocused();
  await expect(more).toHaveCSS("opacity", "1");
});

test("removed, it says so with Undo, and the focus goes to the one in its place", async ({
  page,
}) => {
  await open(page, RISERS);
  await rows(page).nth(1).getByRole("button", { name: "More" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Adjust Frame" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(3);
  await expect(toast(page)).toContainText("Removed the detail");
  await expect(crop(page, 1)).toBeFocused();
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).nth(1)).toContainText("One warm line against all that green");
});

test("what an agent does shows as it does it, with its mark, also where the person is", async ({
  page,
}) => {
  await open(page, RISERS);
  await page.evaluate(async () => {
    const p = window.__pointed;
    await p?.agent.call("details.add", {
      itemId: p.ids["Risers, issue 12"] as never,
      place: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 },
      words: "The R leans on the i",
    });
  });
  await expect(rows(page)).toHaveCount(5);
  await expect(rows(page).nth(4).locator(".sq-agent-mark")).toHaveCount(1);
  await crop(page, 4).click();
  await still(page);
  await page.evaluate(async () => {
    const p = window.__pointed;
    const r = await p?.client.call("items.get", { ids: [p.ids["Risers, issue 12"] as never] });
    const last = r?.items[0]?.details?.at(-1);
    if (last) await p?.agent.call("details.remove", { id: last.id });
  });
  await expect(rows(page)).toHaveCount(4);
  await expect(page.locator(".sq-pointed-list [data-there]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(fit(page)).toHaveAttribute("aria-pressed", "true");
});

test("fifty fold to four, six show at most, and hidden ones say their words on the picture", async ({
  page,
}) => {
  await open(page, "Fifty parts");
  await expect(rows(page)).toHaveCount(4);
  await rest(page, [0.47, 0.42]);
  await expect.poll(async () => (await shown(page)).length).toBeGreaterThan(0);
  const clear = await shown(page);
  expect(clear.length).toBeLessThanOrEqual(6);
  expect(clear.filter((c) => c === 1)).toHaveLength(1);
  await expect(words(page)).toBeVisible();
  await page.getByRole("button", { name: "Show All · 50 details" }).click();
  await expect(rows(page)).toHaveCount(50);
  await rest(page, [0.47, 0.42]);
  await expect(page.locator(".sq-pointed-list [data-lit]")).toHaveCount(1);
  await expect(words(page)).toHaveCount(0);
});

// ------------------------------------------------- nobody's words are thrown away

const refusal = (p: Page) => p.locator(".sq-pointed-field [role=alert]");
const FULL = "This picture has 50 details, the most it can hold.";

/** The core is not there to answer what changes a detail, and then is again. */
const away = (page: Page, is: boolean): Promise<void> =>
  page.evaluate((is) => {
    const client = window.__pointed?.client as unknown as {
      call(command: string, ...rest: unknown[]): Promise<unknown>;
      was?: (command: string, ...rest: unknown[]) => Promise<unknown>;
    };
    client.was ??= client.call.bind(client);
    const { was } = client;
    client.call = (command, ...rest) =>
      is && command.startsWith("details.")
        ? Promise.reject(new Error("the library is not answering"))
        : was(command, ...rest);
  }, is);
const byAgent = (page: Page, title: string, many: number, words?: string): Promise<void> =>
  page.evaluate(
    async ([title, many, words]) => {
      const p = window.__pointed;
      for (let i = 0; i < many; i++)
        await p?.agent.call("details.add", {
          itemId: p.ids[title] as never,
          place: { x: 0.02 * (i % 40), y: 0.05, width: 0.02, height: 0.02 },
          ...(words ? { words } : {}),
        });
    },
    [title, many, words] as const,
  );
async function writing(page: Page, words: string): Promise<void> {
  await page.getByRole("button", { name: "Add a Detail" }).click();
  await drag(page, [0.5, 0.5], [0.7, 0.6]);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(words);
}

test("a picture that holds no more says so before there is a frame", async ({ page }) => {
  await open(page, "Fifty parts");
  const refused = async () => {
    await expect(toast(page)).toHaveText(FULL);
    await expect(asking(page)).toHaveCount(0);
    await expect(frame(page)).toHaveCount(0);
    await expect(view(page)).not.toHaveAttribute("data-making");
    await toast(page).getByRole("button", { name: "Dismiss", includeHidden: true }).click();
    await expect(toast(page)).toHaveCount(0);
  };
  await page.getByRole("button", { name: "Add a Detail" }).click();
  await refused();
  await view(page).focus();
  await page.keyboard.press("d");
  await refused();
  await page.keyboard.press("ControlOrMeta+k");
  await page.locator("[data-palette] input").fill("add detail");
  await page.keyboard.press("Enter");
  await refused();
});

test("so does one whose words are full", async ({ page }) => {
  await open(page, "Plain poster");
  await byAgent(page, "Plain poster", 10, "x".repeat(2000));
  await page.getByRole("button", { name: "Add a Detail" }).click();
  await expect(toast(page)).toHaveText(
    "The details of this picture hold at most 20,000 characters together, so some words have to go first.",
  );
  await expect(asking(page)).toHaveCount(0);
});

test("somebody else adds the fiftieth meanwhile: the words stay, with the reason beside them", async ({
  page,
}) => {
  await open(page, "Plain poster");
  await byAgent(page, "Plain poster", 49);
  await writing(page, "One too many");
  await byAgent(page, "Plain poster", 1);
  await page.keyboard.press("Enter");
  await expect(refusal(page)).toHaveText(
    "Could not add the detail: this picture has 50 details, the most it can hold.",
  );
  await expect(field(page)).toHaveValue("One too many");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAccessibleDescription(/Could not add the detail/);
  await expect(frame(page)).toHaveCount(1);
  await expect(toast(page)).toHaveCount(0);
  // Room again, and the same press keeps it.
  await page.evaluate(async () => {
    const p = window.__pointed;
    const r = await p?.client.call("items.get", { ids: [p.ids["Plain poster"] as never] });
    const last = r?.items[0]?.details?.at(-1);
    if (last) await p?.agent.call("details.remove", { id: last.id });
  });
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveCount(0);
  await expect
    .poll(async () => (await kept(page, "Plain poster")).at(-1)?.words)
    .toBe("One too many");
});

test("the core is away: the words stay, here, and when the picture is left and opened again", async ({
  page,
}) => {
  await open(page, RISERS);
  await writing(page, "Written while it was away");
  await away(page, true);
  await page.keyboard.press("Enter");
  await expect(refusal(page)).toHaveText("Could not add the detail: the library is not answering.");
  await expect(field(page)).toHaveValue("Written while it was away");
  // Left all the same: said once more, now where it can be read.
  await page.getByRole("button", { name: "Next" }).first().click();
  await expect(field(page)).toHaveCount(0);
  await expect(toast(page)).toContainText("Open it again and the words are there");
  await page.getByRole("button", { name: "Previous" }).first().click();
  await expect(field(page)).toHaveValue("Written while it was away");
  await expect(frame(page)).toHaveCount(1);
  // And through closing it.
  await page.getByRole("button", { name: "Close" }).click();
  await expect(view(page)).toHaveCount(0);
  await show(page, RISERS);
  await expect(field(page)).toHaveValue("Written while it was away");
  await away(page, false);
  await field(page).focus();
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveCount(0);
  await expect.poll(async () => (await kept(page)).at(-1)?.words).toBe("Written while it was away");
  near((await kept(page)).at(-1)?.place, 0.5, 0.5, 0.2, 0.1);
});

test("the picture is deleted forever meanwhile: the words stay to be copied", async ({ page }) => {
  await open(page, "Plain poster");
  await writing(page, "Nowhere to put these");
  await page.evaluate(async () => {
    const p = window.__pointed;
    const ids = [p?.ids["Plain poster"] as never];
    await p?.client.call("items.trash", { ids });
    await p?.client.call("items.deleteForever", { ids });
  });
  await expect(field(page)).toHaveValue("Nowhere to put these");
  await field(page).focus();
  await page.keyboard.press("Enter");
  await expect(refusal(page)).toHaveText(
    "Could not add the detail: this picture was deleted meanwhile.",
  );
  await expect(field(page)).toHaveValue("Nowhere to put these");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveCount(0);
});

test("changed words that are not saved stay in their row, with the reason under them", async ({
  page,
}) => {
  await open(page, RISERS);
  const row = rows(page).nth(1);
  const said = row.getByRole("textbox");
  await away(page, true);
  await said.click();
  await said.fill("One warm line, and it holds");
  await page.keyboard.press("Enter");
  const why = row.getByRole("alert");
  await expect(why).toHaveText("Could not save the words: the library is not answering.");
  await expect(row.locator("p").first()).toHaveText("One warm line, and it holds");
  await expect(toast(page)).toHaveCount(0);
  // Left and opened again they are there still, and the next try saves them.
  await page.getByRole("button", { name: "Next" }).first().click();
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Previous" }).first().click();
  await expect(row.locator("p").first()).toHaveText("One warm line, and it holds");
  await expect(why).toBeVisible();
  await away(page, false);
  await said.click();
  await page.keyboard.press("Enter");
  await expect(why).toHaveCount(0);
  await expect.poll(async () => (await kept(page))[1]?.words).toBe("One warm line, and it holds");
  // Escape gives them up for the ones that are saved.
  await away(page, true);
  await said.click();
  await said.fill("Something else");
  await page.keyboard.press("Enter");
  await expect(why).toBeVisible();
  await said.click();
  await page.keyboard.press("Escape");
  await expect(why).toHaveCount(0);
  await expect(row.locator("p").first()).toHaveText("One warm line, and it holds");
});

test("a detail an agent removes while its words are written keeps its row until they are let go", async ({
  page,
}) => {
  await open(page, RISERS);
  const said = rows(page).nth(1).getByRole("textbox");
  await said.click();
  await said.fill("Still being written");
  await page.evaluate(async () => {
    const p = window.__pointed;
    const r = await p?.client.call("items.get", { ids: [p.ids["Risers, issue 12"] as never] });
    const second = r?.items[0]?.details?.[1];
    if (second) await p?.agent.call("details.remove", { id: second.id });
  });
  await expect.poll(async () => (await kept(page)).length).toBe(3);
  await expect(rows(page)).toHaveCount(4);
  await expect(said).toBeFocused();
  await expect(said).toHaveValue("Still being written");
  await page.keyboard.press("Enter");
  await expect(rows(page).nth(1).getByRole("alert")).toHaveText(
    "Could not save the words: this detail was removed meanwhile.",
  );
  await expect(rows(page).nth(1).locator("p").first()).toHaveText("Still being written");
  await said.click();
  await page.keyboard.press("Escape");
  await expect(rows(page)).toHaveCount(3);
});

test("a sixth unfolds the list, so that it shows where it landed", async ({ page }) => {
  await open(page, RISERS);
  for (const y of [0.3, 0.4]) {
    await page.getByRole("button", { name: "Add a Detail" }).click();
    await drag(page, [0.1, y], [0.2, y + 0.05]);
    await page.keyboard.press("Enter");
    await expect(field(page)).toHaveCount(0);
  }
  await expect(rows(page)).toHaveCount(6);
  await expect(page.getByRole("button", { name: "Show Less" })).toBeVisible();
});

test("many by an agent after the person's own fold the list", async ({ page }) => {
  await open(page, "Plain poster");
  await page.getByRole("button", { name: "Add a Detail" }).click();
  await drag(page, [0.1, 0.3], [0.2, 0.35]);
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(1);
  await page.evaluate(async () => {
    const p = window.__pointed;
    for (let i = 0; i < 7; i++)
      await p?.agent.call("details.add", {
        itemId: p.ids["Plain poster"] as never,
        place: { x: 0.1 * i, y: 0.6, width: 0.05, height: 0.05 },
      });
  });
  await expect(page.getByRole("button", { name: "Show All · 8 details" })).toBeVisible();
  await expect(rows(page)).toHaveCount(4);
});

test("with the Inspector hidden the line says what to do, and the words stand under their part", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await open(page, RISERS);
  await rest(page, RAIL);
  await expect(words(page)).toHaveText("One warm line against all that green");
  const b = await drawn(page);
  expect((await box(words(page))).y).toBeGreaterThan(b.y + 0.715 * b.height);
  await page.keyboard.press("d");
  await rest(page, [0.3, 0.3]);
  await expect(words(page)).toHaveCount(0);
  await expect(page.locator(".sq-focus-caption")).toHaveText(
    "Drag over a part of the pictureEsc to cancel",
  );
  // Further in there is no line, and it is said over the picture.
  await page.keyboard.press("ControlOrMeta+1");
  await expect(page.locator(".sq-pointed-hint")).toContainText("Drag over a part of the picture");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-pointed-hint")).toHaveCount(0);
  await expect(view(page)).toBeVisible();
});

test("on a PDF each is on its page: going there turns to it, a new one is of the page shown", async ({
  page,
}) => {
  const book = "Orchard Press brand book";
  await open(page, book);
  await expect(page.locator(".sq-pdf[data-up]")).toBeAttached();
  await still(page);
  await expect(rows(page)).toHaveCount(3);
  const sheet = page.locator(".sq-pdf-page[data-shown]");
  const start = await box(sheet);
  await crop(page, 2).click();
  await still(page);
  await expect(sheet).toHaveAttribute("data-page", "4");
  const four = await box(sheet);
  expect(four.width).toBeGreaterThan(start.width * 1.5);
  expect(Math.abs(four.x + 0.2 * four.width - (1440 - 304) / 2)).toBeLessThan(four.width * 0.35);
  await page.keyboard.press("Escape");
  await still(page);
  await expect(sheet).toHaveAttribute("data-page", "1");
  expect(await box(sheet)).toEqual(start);

  await page.keyboard.press("PageDown");
  await still(page);
  await expect(sheet).toHaveAttribute("data-page", "2");
  await page.mouse.move(500, 500);
  await expect.poll(() => shown(page)).toEqual([]);
  await page.getByRole("button", { name: "Add a Detail" }).click();
  const two = await box(sheet);
  await page.mouse.move(two.x + 40, two.y + 40);
  await page.mouse.down();
  await page.mouse.move(two.x + 240, two.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(4);
  const made = (await kept(page, book)).at(-1);
  expect(made?.place.page).toBe(2);
  near(made?.place, 40 / two.width, 40 / two.height, 200 / two.width, 160 / two.height);
});

test("to another page and back it glides as well, the corners on their part in every frame", async ({
  page,
}) => {
  await open(page, "Orchard Press brand book");
  await expect(page.locator(".sq-pdf[data-up]")).toBeAttached();
  await still(page);
  await film(page, ".sq-pdf[data-up] .sq-pdf-page[data-shown]");
  await crop(page, 2).click();
  await still(page);
  const there = await filmed(page);
  expect(sizes(there)).toBeGreaterThan(CUT);
  expect(Math.max(...there.map((f) => f.off))).toBeLessThan(1);
  await page.keyboard.press("Escape");
  await still(page);
  const back = await filmed(page);
  const widths = back.map((f) => f.w);
  // The page before comes as far in as this one was, and goes out from there.
  expect(sizes(back)).toBeGreaterThan(CUT);
  widths.forEach((w, i) => {
    expect(w).toBeLessThanOrEqual((widths[i - 1] ?? w) + 0.5);
  });
  expect(Math.max(...back.map((f) => f.off))).toBeLessThan(1);
});

test("a video's moment is gone to, and a lost picture leaves the words and offers no frame", async ({
  page,
}) => {
  await open(page, "Dusk over the bay");
  await expect(rows(page)).toHaveCount(2);
  await expect(crop(page, 0)).toHaveText("0:02.40");
  await crop(page, 0).click();
  await expect(crop(page, 0)).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() =>
      page.locator("video.sq-focus-media").evaluate((v: HTMLVideoElement) => v.currentTime),
    )
    .toBeCloseTo(2.4, 1);
  await expect(page.locator("video.sq-focus-media")).toHaveJSProperty("paused", true);
  // One of its still is of no frame of the video: its frame stays where it is.
  await rows(page).nth(1).hover();
  await rows(page).nth(1).getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Remove Detail"]);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Close" }).click();
  await expect(view(page)).toHaveCount(0);
  await show(page, "Nolu, its picture lost");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("The peach panel does all the selling");
  await expect(page.locator(".sq-pointed-crop")).toHaveCount(0);
  await rows(page).first().hover();
  await rows(page).first().getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Remove Detail"]);
});

/** The open video came to this moment, in seconds, and does not go on from there. */
async function standsAt(page: Page, moment: number): Promise<void> {
  const video = page.locator("video.sq-focus-media");
  const at = () => video.evaluate((v: HTMLVideoElement) => [v.paused, v.currentTime]);
  await expect.poll(async () => (await at())[1]).toBeCloseTo(moment, 1);
  await page.waitForTimeout(300);
  expect((await at())[0]).toBe(true);
  expect((await at())[1]).toBeCloseTo(moment, 1);
}

test("a moment asked for before the video has a frame is where it opens, standing", async ({
  page,
}) => {
  let release = () => {};
  const released = new Promise<void>((r) => {
    release = r;
  });
  await page.route(/dusk[^/]*\.mp4/, async (route) => {
    await released;
    await route.continue();
  });
  await open(page, "Dusk over the bay");
  await crop(page, 0).click();
  await expect(crop(page, 0)).toHaveAttribute("aria-pressed", "true");
  release();
  await standsAt(page, 2.4);
});

test("a moment asked for in the instant the video begins is gone to as well", async ({ page }) => {
  let release = () => {};
  const released = new Promise<void>((r) => {
    release = r;
  });
  await page.route(/dusk[^/]*\.mp4/, async (route) => {
    await released;
    await route.continue();
  });
  await open(page, "Dusk over the bay");
  await expect(crop(page, 0)).toBeVisible();
  // Pressed once it has its first frame, and before the page has drawn that it has.
  await page.evaluate(() => {
    const of = HTMLMediaElement.prototype;
    const { play } = of;
    of.play = function () {
      of.play = play;
      const begun = play.call(this);
      document.querySelector<HTMLElement>(".sq-pointed-crop")?.click();
      return begun;
    };
  });
  release();
  await standsAt(page, 2.4);
});

test("a moment asked for while a video that played on its card still opens is gone to", async ({
  page,
}) => {
  // Opened once before, so that nothing of the view is still to be loaded.
  await open(page, "Dusk over the bay");
  await expect(crop(page, 0)).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(view(page)).toHaveCount(0);
  const card = page.getByRole("option", { name: /Dusk over the bay/ });
  await page.mouse.move(0, 0);
  await card.hover();
  await expect(card.locator("video[data-shown]")).toBeAttached();
  await card.focus();
  const early = await page.evaluate(
    () =>
      new Promise<boolean>((done) => {
        new MutationObserver((_, watch) => {
          const crop = document.querySelector<HTMLElement>(".sq-pointed-crop");
          if (!crop) return;
          watch.disconnect();
          done(!document.querySelector(".sq-focus-bar"));
          crop.click();
        }).observe(document.body, { childList: true, subtree: true });
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
        );
      }),
  );
  // Else the player was there already, and this proves nothing.
  expect(early).toBe(true);
  await standsAt(page, 2.4);
});

test("a step to the next picture leaves nothing of a frame, and keeps what was written", async ({
  page,
}) => {
  await open(page, RISERS);
  await crop(page, 1).click();
  await still(page);
  await page.keyboard.press("j");
  await expect(page.locator(".sq-pointed-list [data-there]")).toHaveCount(0);
  await page.keyboard.press("k");
  await still(page);
  await expect(fit(page)).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Add a Detail" }).click();
  await drag(page, [0.5, 0.3], [0.7, 0.4]);
  await page.keyboard.type("Seen in passing");
  await page.getByRole("button", { name: "Next" }).first().click();
  await expect(field(page)).toHaveCount(0);
  await expect(frame(page)).toHaveCount(0);
  await expect.poll(async () => (await kept(page)).at(-1)?.words).toBe("Seen in passing");
});

test("a search that finds a picture by what was said of a part quotes it, and opens where it is", async ({
  page,
}) => {
  await openStory(page, STORY);
  const search = page.locator(".sq-search input");
  const caption = page.locator(".sq-card-quote");
  await search.fill("figure four");
  const card = page.locator(".sq-grid [role='option']");
  await expect(card).toHaveCount(1);
  await expect(caption).toHaveText("“The same figure four pages on”");
  await expect(caption.locator("mark")).toHaveText(["figure", "four"]);
  await expect(card).toHaveAccessibleDescription(/Detail: “The same figure four pages on”/);
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(view(page)).toBeVisible();
  await expect(page.locator(".sq-pdf-page[data-shown]")).toHaveAttribute("data-page", "4");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(view(page)).toHaveCount(0);

  // Other words for it, by an agent: the card is what comes closest now, for the words of another.
  await page.evaluate(async () => {
    const p = window.__pointed;
    const r = await p?.client.call("items.get", {
      ids: [p.ids["Orchard Press brand book"] as never],
    });
    const last = r?.items[0]?.details?.at(-1);
    if (last) await p?.agent.call("details.update", { id: last.id, words: "Another numeral" });
  });
  await expect(caption).toHaveText("“The figure alone carries the page”");

  // One the folded list would hide is shown.
  await search.fill("flat rule");
  await expect(caption).toHaveText("“As flat as a rule”");
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(7);
});
