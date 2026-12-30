import { expect, type Page, test } from "@playwright/test";
import { boxAtRest, openStory } from "../helpers/story.ts";

// The Collections page as shelves: what is out of sight costs nothing, a shelf and the page each
// keep their own scrolling, and the order, the sizes and the places are kept.

const list = (page: Page) => page.getByRole("list", { name: "Collections" });
const shelf = (page: Page, name: string) =>
  list(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: new RegExp(`^${name},`) }) });
const link = (page: Page, name: string) =>
  list(page).getByRole("link", { name: new RegExp(`^${name},`) });
const names = (page: Page) => list(page).locator(".sq-collection-title").allTextContents();
const reads = (page: Page) => page.evaluate(() => window.__collectionsMock?.shelfReads() ?? -1);
const pageTop = (page: Page) =>
  page.evaluate(() => Math.round(document.querySelector(".sq-collections")?.scrollTop ?? -1));
const stripLeft = (page: Page, name: string) =>
  shelf(page, name)
    .locator(".sq-shelf-strip")
    .evaluate((el) => Math.round(el.scrollLeft));

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-collections--${story}`);
  await expect(page.locator(".sq-collections")).not.toHaveAttribute("data-settling");
}

async function choose(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitemradio", { name: item, exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

test("of 306 shelves only those near the view have elements or are read", async ({ page }) => {
  await open(page, "many");
  const rows = list(page).getByRole("listitem");
  expect(await rows.count()).toBeLessThan(12);
  await expect(rows.first()).toHaveAttribute("aria-setsize", "306");
  const first = await reads(page);
  expect(first).toBeLessThan(12);
  // A change to one collection reads no other shelf again.
  await page.evaluate(async () => {
    const m = window.__collectionsMock;
    const list = (await m?.client.call("collections.list"))?.collections ?? [];
    const swiss = list.find((c) => c.name === "Swiss");
    if (swiss) await m?.agent.call("collections.update", { id: swiss.id, name: "Swiss 2" });
  });
  await expect(link(page, "Swiss 2")).toBeVisible();
  expect(await reads(page)).toBe(first);
  // The last shelf by its key: the ones between are passed over.
  await link(page, "Typography").focus();
  await page.keyboard.press("End");
  await expect(link(page, "Many 300")).toBeFocused();
  await expect(shelf(page, "Many 300").locator(".sq-shelf-picture").first()).toBeVisible();
  await expect(shelf(page, "Many 300")).toHaveAttribute("aria-posinset", "306");
  expect(await reads(page)).toBeLessThan(first + 14);
  await page.keyboard.press("Home");
  await expect(link(page, "Typography")).toBeFocused();
  await expect.poll(() => pageTop(page)).toBe(0);
});

test("an import elsewhere reads no shelf again; one that gains items is read, alone", async ({
  page,
}) => {
  await open(page, "odd-shelves");
  const before = await reads(page);
  await page.evaluate(async () => {
    const agent = window.__collectionsMock?.agent;
    for (let i = 0; i < 20; i++)
      await agent?.call("items.add", { inputs: [{ kind: "note", text: `note ${i}` }] });
  });
  const lists = () => page.evaluate(() => window.__collectionsMock?.calls("collections.list") ?? 0);
  const listed = await lists();
  await page.evaluate(async () => {
    const m = window.__collectionsMock;
    const list = (await m?.client.call("collections.list"))?.collections ?? [];
    const one = list.find((c) => c.name === "One picture");
    const rows = (await m?.client.call("items.query", { limit: 3 }))?.rows ?? [];
    if (one)
      await m?.agent.call("collections.addItems", {
        id: one.id,
        itemIds: rows.map((r) => r[0]),
      });
  });
  await expect(link(page, "One picture")).toHaveAccessibleName("One picture, 4 items");
  await expect(shelf(page, "One picture").locator(".sq-shelf-picture")).toHaveCount(4);
  expect(await lists()).toBeGreaterThanOrEqual(listed);
  // Once for its new items; at most once more, for the same change heard twice.
  expect((await reads(page)) - before).toBeLessThanOrEqual(2);
});

test("a wheel up and down over a shelf scrolls the page; sideways, the shelf alone", async ({
  page,
}) => {
  await open(page, "odd-shelves");
  const strip = shelf(page, "Everything pinned up.*").locator(".sq-shelf-strip");
  const left = () => strip.evaluate((el) => Math.round(el.scrollLeft));
  await strip.hover();
  const top = await pageTop(page);
  await page.mouse.wheel(150, 0);
  await expect.poll(left).toBe(150);
  expect(await pageTop(page)).toBe(top);
  // Up and down, with the shelf part way along and at its end, the page goes and the shelf stays.
  await page.mouse.wheel(0, 40);
  await expect.poll(() => pageTop(page)).toBe(top + 40);
  expect(await left()).toBe(150);
  await strip.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  const end = await left();
  await strip.hover();
  const now = await pageTop(page);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => pageTop(page)).toBe(now + 60);
  expect(await left()).toBe(end);
});

test("a mouse pages a shelf by the button at its edge, and the keys do from its name", async ({
  page,
}) => {
  await open(page, "odd-shelves");
  const name = "Everything pinned up.*";
  const row = shelf(page, name);
  await row.locator(".sq-shelf-picture").first().hover();
  const edge = (dir: 1 | -1) => row.locator(`.sq-shelf-edge[data-dir='${dir}'] button`);
  await expect(edge(-1)).toHaveCount(0);
  await edge(1).click();
  await expect.poll(() => stripLeft(page, name)).toBeGreaterThan(100);
  await expect(edge(-1)).toBeVisible();
  // To the end: no button leads past it.
  await row.locator(".sq-shelf-strip").evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(edge(1)).toHaveCount(0);
  await link(page, name).focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(() => stripLeft(page, name)).toBe(0);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => stripLeft(page, name)).toBeGreaterThan(100);
  await expect(link(page, name)).toBeFocused();
});

test("the View menu orders the shelves, families whole, and sets their height; both are kept", async ({
  page,
}) => {
  await open(page, "board");
  const top = async (name: string) => (await shelf(page, name).boundingBox())?.y ?? -1;
  const step = async () => (await top("Motion")) - (await top("Typography"));
  const medium = await step();
  await choose(page, "Small");
  await expect.poll(step).toBeLessThan(medium);
  await choose(page, "Name");
  await expect
    .poll(() => names(page))
    .toEqual(["Color studies", "Interiors", "Posters", "Swiss", "Typography", "Motion"]);
  // An order that is not the person's own offers no moves.
  await link(page, "Swiss").focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Move Up" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+1");
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+2");
  await expect.poll(async () => (await names(page))[0]).toBe("Color studies");
});

test("a press on a picture opens the collection; coming back finds the page as it was left", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 560 });
  await open(page, "odd-shelves");
  const name = "Everything pinned up.*";
  await page.locator(".sq-collections").evaluate((el) => {
    el.scrollTop = 260;
  });
  await shelf(page, name)
    .locator(".sq-shelf-strip")
    .evaluate((el) => {
      el.scrollLeft = 220;
    });
  await expect.poll(() => stripLeft(page, name)).toBe(220);
  await shelf(page, name).locator(".sq-shelf-picture").nth(2).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Everything pinned up");
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(page.locator(".sq-collections")).not.toHaveAttribute("data-settling");
  await expect.poll(() => pageTop(page)).toBe(260);
  expect(await stripLeft(page, name)).toBe(220);
  // The room past a short shelf's last picture is the page's: a press there opens nothing.
  await page.locator(".sq-collections").evaluate((el) => {
    el.scrollTop = 0;
  });
  const one = await shelf(page, "One picture").boundingBox();
  if (!one) throw new Error("no shelf");
  await page.mouse.click(one.x + one.width - 60, one.y + 100);
  await expect(list(page)).toBeVisible();
});

test("a drag shows the order it would make; Escape puts the shelf back and sends nothing", async ({
  page,
}) => {
  await open(page, "board");
  const order = await names(page);
  const from = await link(page, "Typography").boundingBox();
  const to = await link(page, "Interiors").boundingBox();
  if (!from || !to) throw new Error("no boxes");
  await page.mouse.move(from.x + 10, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(from.x + 14, from.y + 30, { steps: 3 });
  // Said apart from the order below: a drag that never began, and one that something else ended.
  const held = list(page).locator(".sq-collection[data-dragging]");
  await expect(held).toHaveCount(1);
  // Half way to where the next one stands: the family moves whole, past it and no further.
  await page.mouse.move(from.x + 14, (from.y + to.y) / 2, { steps: 8 });
  await expect
    .poll(async () => (await names(page)).slice(0, 3))
    .toEqual(["Interiors", "Typography", "Motion"]);
  await expect(held).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect.poll(() => names(page)).toEqual(order);
  await page.mouse.up();
  await expect(list(page)).toBeVisible();
  const sent = await page.evaluate(
    () => window.__collectionsMock?.calls("collections.reorder") ?? -1,
  );
  expect(sent).toBe(0);
});

/** The names once the page has drawn what it was told last. */
const drawn = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    const titles = document.querySelectorAll(".sq-collections-list .sq-collection-title");
    return [...titles].map((t) => t.textContent ?? "");
  });
/** Takes a shelf by its name and moves it a little, so that it is held. */
async function hold(page: Page, name: string): Promise<{ x: number; y: number }> {
  // The shelves glide to their places.
  const box = await boxAtRest(link(page, name));
  const at = { x: box.x + 10, y: box.y + 8 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 8, { steps: 2 });
  return at;
}

test("a shelf with one inside it passes each of the others once each way, pixel by pixel", async ({
  page,
}) => {
  await open(page, "board");
  const order = await names(page);
  const [typography, motion, interiors, posters, ...rest] = order;
  expect([typography, motion]).toEqual(["Typography", "Motion"]);
  const orders = [
    order,
    [interiors, typography, motion, posters, ...rest],
    [interiors, posters, typography, motion, ...rest],
  ];
  const at = await hold(page, "Typography");
  // Past the middles of two, and pixel by pixel over where the one inside it stands by then.
  const way = [...Array(30).keys()]
    .map((i) => 10 * i)
    .concat([...Array(100).keys()].map((i) => 300 + i));
  const shown: (string | undefined)[][] = [order];
  const step = async (y: number) => {
    await page.mouse.move(at.x, y);
    const now = await drawn(page);
    if (now.join() !== shown.at(-1)?.join()) shown.push(now);
  };
  for (const y of way) await step(at.y + y);
  expect(shown).toEqual(orders);
  for (const y of way.toReversed()) await step(at.y + y);
  expect(shown).toEqual([...orders, orders[1], order]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("let go one pixel further, a shelf lands in the same place", async ({ page }) => {
  await open(page, "board");
  const order = await names(page);
  const kept = (page: Page) =>
    page.evaluate(async () => {
      const answer = await window.__collectionsMock?.client.call("collections.list");
      return (answer?.collections ?? []).map((c) => c.id);
    });
  const before = await kept(page);
  const landed: string[][] = [];
  for (const more of [0, 1]) {
    const at = await hold(page, "Typography");
    for (let y = at.y + 340; y <= at.y + 360 + more; y++) {
      await page.mouse.move(at.x, y);
      await drawn(page);
    }
    await page.mouse.up();
    // Once the core has the move, and not only the page.
    await expect.poll(() => kept(page)).not.toEqual(before);
    landed.push(await names(page));
    await page.keyboard.press("Meta+z");
    await expect.poll(() => kept(page)).toEqual(before);
    await expect.poll(() => names(page)).toEqual(order);
  }
  expect(landed[1]).toEqual(landed[0]);
  expect(landed[0]).not.toEqual(order);
});

test("an empty shelf is dragged past a full one, also while the page scrolls under it", async ({
  page,
}) => {
  await open(page, "odd-shelves");
  const order = await names(page);
  await link(page, "Album covers").evaluate((el) => el.scrollIntoView({ block: "center" }));
  const at = await hold(page, "Album covers");
  const shown: string[][] = [await drawn(page)];
  const look = async () => {
    const now = await drawn(page);
    if (now.join() !== shown.at(-1)?.join()) shown.push(now);
  };
  const before = await pageTop(page);
  // Up past the full ones by the wheel, the pointer still; then on by the pointer.
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -40);
    await look();
  }
  expect(await pageTop(page)).toBeLessThan(before);
  for (let y = at.y + 8; y >= at.y - 120; y -= 1) {
    await page.mouse.move(at.x, y);
    await look();
  }
  // It has gone up from place to place and never back.
  const places = shown.map((names) => names.indexOf("Album covers"));
  expect(places).toEqual([...places].sort((a, b) => b - a));
  expect(new Set(places).size).toBe(places.length);
  expect(places.at(-1)).toBeLessThan(order.indexOf("Album covers"));
  await page.mouse.up();
  await expect
    .poll(async () => (await names(page)).indexOf("Album covers"))
    .toBe(places.at(-1) ?? -1);
});

test("on a page of empty collections only the first has a whole shelf", async ({ page }) => {
  await open(page, "all-empty");
  const heights = await list(page)
    .locator(".sq-shelf-empty")
    .evaluateAll((els) => els.map((el) => el.clientHeight));
  expect(heights).toHaveLength(3);
  expect(heights[0]).toBeGreaterThanOrEqual(152);
  expect(heights.slice(1)).toEqual([36, 36]);
});

test("a new collection opens a shelf at the end, in view, that waits for its name", async ({
  page,
}) => {
  await open(page, "odd-shelves");
  await page.getByRole("button", { name: "New Collection" }).click();
  const field = page.getByRole("textbox", { name: "New collection name" });
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport();
  await field.fill("Shop signs");
  await page.keyboard.press("Enter");
  await expect(link(page, "Shop signs")).toBeFocused();
  await expect(shelf(page, "Shop signs")).toContainText("Drop pictures here");
});

test("a shelf an agent app fills shows its items as they come, and the app's dot by its name", async ({
  page,
}) => {
  await open(page, "board");
  await expect(shelf(page, "Posters")).toContainText("Drop pictures here");
  await page.evaluate(async () => {
    const m = window.__collectionsMock;
    const list = (await m?.client.call("collections.list"))?.collections ?? [];
    const posters = list.find((c) => c.name === "Posters");
    const rows = (await m?.client.call("items.query", { limit: 2 }))?.rows ?? [];
    if (posters)
      await m?.agent.call("collections.addItems", {
        id: posters.id,
        itemIds: rows.map((r) => r[0]),
      });
  });
  await expect(shelf(page, "Posters").locator(".sq-shelf-picture")).toHaveCount(2);
  const dot = shelf(page, "Posters").getByRole("img", { name: /Story agent.*is working here/ });
  await expect(dot).toBeVisible();
  const name = await shelf(page, "Posters").locator(".sq-collection-title").boundingBox();
  const at = await dot.boundingBox();
  expect((at?.x ?? 0) - ((name?.x ?? 0) + (name?.width ?? 0))).toBe(8);
});
