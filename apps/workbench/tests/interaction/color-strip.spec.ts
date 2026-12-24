import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The grid's scroll bar in the order by color: nothing at rest, a handle in the color of its place
// while the page scrolls, the whole order as a ribbon with the pointer at the edge. It stands in for
// the system's bar, so it does what that does.

const strip = (page: Page) => page.getByRole("slider", { name: "Color" });
const word = (page: Page) => page.locator(".sq-color-strip-word");
const ribbon = (page: Page) => page.locator(".sq-color-strip > .sq-color-strip-ribbon");
const handle = (page: Page) => page.locator(".sq-color-strip-handle");
const seen = (page: Page, part: "ribbon" | "handle" | "word" | "track") =>
  expect.poll(() =>
    page.evaluate(
      (part) =>
        getComputedStyle(
          document.querySelector(`.sq-color-strip > .sq-color-strip-${part}`) as Element,
        ).opacity,
      part,
    ),
  );
const scrolled = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.scrollTop ?? -1);
const most = (page: Page) =>
  page.evaluate(() => {
    const grid = document.querySelector(".sq-grid") as HTMLElement;
    return grid.scrollHeight - grid.clientHeight;
  });
const selected = (page: Page) =>
  page.locator(".sq-shell-grid [role='option'][aria-selected='true']").count();

/** By Color with the strip there and its colors read. */
async function open(page: Page, story = "museum"): Promise<{ x: number; y: number; h: number }> {
  await openStory(page, `app-by-color--${story}`);
  await expect(strip(page)).toBeVisible();
  await expect
    .poll(() => ribbon(page).evaluate((e) => getComputedStyle(e).backgroundImage))
    .toContain("linear-gradient");
  const box = await strip(page).boundingBox();
  if (!box) throw new Error("no strip");
  return { x: box.x + box.width / 2, y: box.y, h: box.height };
}
async function choose(page: Page, name: string): Promise<void> {
  const view = page.getByRole("button", { name: "View", exact: true });
  await view.click();
  await page
    .locator(".sq-shell-view-menu")
    .getByRole("menuitemradio", { name, exact: true })
    .click();
  await expect(view).toHaveAttribute("aria-expanded", "false");
}
/** Over the ribbon, down its height, until the word is this one; the height it was found at. */
async function find(page: Page, at: { x: number; y: number; h: number }, name: string) {
  for (let y = at.y + 4; y < at.y + at.h; y += 6) {
    await page.mouse.move(at.x, y);
    if ((await word(page).textContent()) === name) return y + 12;
  }
  throw new Error(`no ${name} on the strip`);
}

test("it is there only in By Color, and shows nothing at rest", async ({ page }) => {
  await openStory(page, "app-by-color--newest");
  await expect(strip(page)).toHaveCount(0);
  await choose(page, "By Color");
  await expect(strip(page)).toBeVisible();
  await expect(page.locator(".sq-grid[data-own-bar]")).toHaveCount(1);
  await page.mouse.move(400, 400);
  for (const part of ["ribbon", "handle", "word", "track"] as const)
    await seen(page, part).toBe("0");
  await choose(page, "Newest First");
  await expect(strip(page)).toHaveCount(0);
  await expect(page.locator(".sq-grid[data-own-bar]")).toHaveCount(0);
});

test("the handle comes with the scrolling, in the color of its place, and goes again", async ({
  page,
}) => {
  await open(page);
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 900);
  await seen(page, "handle").toBe("1");
  await seen(page, "ribbon").toBe("0");
  // The ribbon inside it stands still: it goes up by as much as the handle goes down.
  await expect
    .poll(() =>
      handle(page).evaluate((e) => {
        const inner = e.firstElementChild as HTMLElement;
        const y = (el: HTMLElement) => new DOMMatrix(getComputedStyle(el).transform).f;
        return y(e as HTMLElement) > 20 && Math.abs(y(e as HTMLElement) + y(inner)) < 0.01;
      }),
    )
    .toBe(true);
  await seen(page, "handle").toBe("0");
});

test("a press goes to the color under the pointer, and selects nothing", async ({ page }) => {
  const at = await open(page);
  await page.mouse.move(at.x, at.y + 20);
  await seen(page, "ribbon").toBe("1");
  await seen(page, "word").toBe("1");
  const y = await find(page, at, "Blue");
  await page.mouse.move(at.x, y);
  await expect(word(page)).toHaveText("Blue");
  await page.mouse.click(at.x, y);
  // The picture in the middle of the window is a blue one.
  await expect(strip(page)).toHaveAttribute("aria-valuetext", "Blue");
  expect(await scrolled(page)).toBeGreaterThan(1000);
  expect(await selected(page)).toBe(0);
  await expect(page.locator(".sq-grid-lasso")).toHaveCount(0);
});

test("a drag holds on when it leaves the edge sideways, and ends at the page's ends", async ({
  page,
}) => {
  const at = await open(page);
  const box = await handle(page).boundingBox();
  if (!box) throw new Error("no handle");
  const grip = box.y + box.height / 2;
  await page.mouse.move(at.x, grip);
  await page.mouse.down();
  expect(await scrolled(page)).toBe(0);
  await page.mouse.move(at.x - 300, grip + 200, { steps: 6 });
  const there = await scrolled(page);
  expect(there / (await most(page))).toBeCloseTo(200 / (at.h - box.height), 1);
  await seen(page, "ribbon").toBe("1");
  await page.mouse.move(at.x - 300, 5000, { steps: 4 });
  expect(await scrolled(page)).toBe(await most(page));
  await page.mouse.move(at.x - 300, 400, { steps: 4 });
  await page.mouse.up();
  await seen(page, "ribbon").toBe("0");
  const after = await scrolled(page);
  await page.mouse.move(at.x - 300, 600, { steps: 3 });
  expect(await scrolled(page)).toBe(after);
  expect(await selected(page)).toBe(0);
});

test("the wheel over it scrolls the page", async ({ page }) => {
  const at = await open(page);
  await page.mouse.move(at.x, at.y + 100);
  await page.mouse.wheel(0, 700);
  await expect.poll(() => scrolled(page)).toBe(700);
});

test("keys go from color to color, and it says which", async ({ page }) => {
  await open(page);
  await strip(page).focus();
  const said: (string | null)[] = [];
  const places: number[] = [];
  for (let i = 0; i < 14; i++) {
    said.push(await strip(page).getAttribute("aria-valuetext"));
    places.push(await scrolled(page));
    await page.keyboard.press("ArrowDown");
  }
  const colors = said.filter((s, i) => s !== said[i - 1]);
  expect(colors).toEqual(expect.arrayContaining(["Red", "Orange", "Green", "Blue", "Brown"]));
  expect(new Set(colors).size).toBe(colors.length);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  await page.keyboard.press("Home");
  await expect.poll(() => scrolled(page)).toBe(0);
  await page.keyboard.press("End");
  await expect.poll(async () => (await scrolled(page)) === (await most(page))).toBe(true);
});

test("a page that does not scroll has none", async ({ page }) => {
  await open(page);
  await page.locator("input[aria-label='Search this view']").fill("pigments");
  await expect.poll(() => page.locator(".sq-shell-grid [role='option']").count()).toBe(1);
  await expect(page.locator(".sq-color-strip")).toBeHidden();
  await page.locator("input[aria-label='Search this view']").fill("");
  await expect(strip(page)).toBeVisible();
});

test("scrolling moves the handle and touches nothing else of it", async ({ page }) => {
  await open(page, "five-thousand");
  await page.mouse.move(400, 400);
  const touched = await page.evaluate(async () => {
    const el = document.querySelector(".sq-color-strip") as HTMLElement;
    const grid = document.querySelector(".sq-grid") as HTMLElement;
    const seen = new Set<string>();
    const watch = new MutationObserver((list) => {
      for (const m of list)
        seen.add(`${m.type} ${m.attributeName} ${(m.target as HTMLElement).className}`);
    });
    watch.observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
    for (let i = 0; i < 40; i++) {
      grid.scrollTop += 900;
      await new Promise((r) => requestAnimationFrame(r));
    }
    for (const m of watch.takeRecords())
      seen.add(`${m.type} ${m.attributeName} ${(m.target as HTMLElement).className}`);
    watch.disconnect();
    return [...seen].sort();
  });
  expect(touched).toEqual([
    "attributes data-scrolling sq-color-strip",
    "attributes style sq-color-strip-handle",
    "attributes style sq-color-strip-ribbon",
  ]);
});

test("while an agent saves, the colors are read calmly", async ({ page }) => {
  await open(page);
  const reads = await page.evaluate(async () => {
    const { client } = window.__byColor ?? {};
    if (!client) throw new Error("no client");
    let reads = 0;
    const call = client.call;
    client.call = ((command: string, ...rest: unknown[]) => {
      const [params] = rest as [{ ids?: string[] }?];
      if (command === "items.get" && (params?.ids?.length ?? 0) > 100) reads++;
      return (call as (...all: unknown[]) => unknown).call(client, command, ...rest);
    }) as typeof call;
    const until = performance.now() + 4000;
    for (let i = 0; performance.now() < until; i++) {
      await client.call("items.add", { inputs: [{ kind: "note", text: `Kept ${i}` }] });
      await new Promise((r) => setTimeout(r, 100));
    }
    client.call = call;
    return reads;
  });
  expect(reads).toBeGreaterThan(0);
  expect(reads).toBeLessThanOrEqual(6);
});
