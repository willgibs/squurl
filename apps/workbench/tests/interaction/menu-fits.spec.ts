import { expect, type Locator, type Page, test } from "@playwright/test";
import { atRest, openStory } from "../helpers/story.ts";

// A menu opened at the pointer is whole wherever the click is: it opens down or up from the pointer
// when there is room, else it moves along until every row is inside the window. Only a window
// shorter than the menu makes it scroll. The card here is a picture in an open collection on the
// Mac: the menu with every row a card can have.

const CARD = ".sq-grid [role='option']";
const EDGE = 5; // the menu's distance to the window's edge
const menuNamed = (page: Page, name: string | RegExp) => page.getByRole("menu", { name });
const cardMenu = (page: Page) => menuNamed(page, "1 selected item");
const submenu = (page: Page) => menuNamed(page, "Add to Collection");

/** Opens the story and closes the menu it opened with. */
async function open(page: Page, height: number): Promise<void> {
  await page.setViewportSize({ width: 1280, height });
  await openStory(page, "app-collections--item-menu");
  await expect(submenu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** A point on a picture in the grid as near `y` as one is (its middle column first). */
const pointNear = (page: Page, y: number) =>
  page.evaluate(
    ({ card, y }) => {
      for (let d = 0; d < innerHeight; d += 4) {
        for (const at of [y - d, y + d]) {
          if (at < 1 || at > innerHeight - 2) continue;
          for (let x = innerWidth * 0.55; x < innerWidth - 8; x += 24) {
            const el = document.elementFromPoint(x, at)?.closest<HTMLElement>(card);
            if (!el) continue;
            const item = window.__squurlShell?.grid?.controller.record(Number(el.dataset.idx));
            if (item?.kind === "image") return { x: Math.round(x), y: at };
          }
        }
      }
      throw new Error("no picture in the grid");
    },
    { card: CARD, y },
  );

/** How a menu stands: its box, whether it scrolls, and the rows not wholly inside the window. */
const standing = (menu: Locator) =>
  menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cut = [...el.querySelectorAll("[role^='menuitem']")].filter((row) => {
      const b = row.getBoundingClientRect();
      return (
        b.top < Math.max(0, r.top) ||
        b.bottom > Math.min(innerHeight, r.bottom) ||
        b.left < Math.max(0, r.left) ||
        b.right > Math.min(innerWidth, r.right)
      );
    });
    return {
      top: r.top,
      bottom: r.bottom,
      left: r.left,
      right: r.right,
      height: r.height,
      scrolls: [...el.children].some((rows) => rows.scrollHeight > rows.clientHeight),
      rows: el.querySelectorAll("[role^='menuitem']").length,
      cut: cut.map((row) => row.textContent),
    };
  });

for (const height of [500, 780]) {
  test(`at ${height} a card's menu is whole from the top, the middle and the bottom`, async ({
    page,
  }) => {
    await open(page, height);
    for (const part of [0, 0.35, 0.5, 0.65, 1]) {
      const at = await pointNear(page, Math.round(height * part));
      await page.mouse.click(at.x, at.y, { button: "right" });
      const menu = cardMenu(page);
      await expect(menu.getByRole("menuitem", { name: "Open in Preview" })).toBeVisible();
      await atRest(menu);
      const m = await standing(menu);
      const where = `pointer at ${at.x}, ${at.y}: ${JSON.stringify(m)}`;
      expect(m.rows, where).toBe(14);
      expect(m.cut, where).toEqual([]);
      expect(m.scrolls, where).toBe(false);
      expect(m.top, where).toBeGreaterThanOrEqual(EDGE - 1);
      expect(m.bottom, where).toBeLessThanOrEqual(height - EDGE + 1);
      // Beside the pointer always, and down or up from it when there is room.
      expect(Math.min(Math.abs(m.left - at.x), Math.abs(m.right - at.x)), where).toBeLessThan(1);
      if (at.y + 6 + m.height < height - 10) expect(m.top, where).toBeCloseTo(at.y + 6, 0);
      else if (at.y - 6 - m.height > 10) expect(m.bottom, where).toBeCloseTo(at.y - 6, 0);

      await menu.getByRole("menuitem", { name: "Add to Collection" }).hover();
      await expect(submenu(page)).toBeVisible();
      await atRest(submenu(page));
      const s = await standing(submenu(page));
      expect(s.cut, `submenu, ${where}: ${JSON.stringify(s)}`).toEqual([]);
      expect(s.scrolls, `submenu, ${where}`).toBe(false);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
    }
  });
}

test("in a window shorter than the menu it is as tall as the window allows and scrolls", async ({
  page,
}) => {
  await open(page, 340);
  const at = await pointNear(page, 170);
  await page.mouse.click(at.x, at.y, { button: "right" });
  const menu = cardMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Open in Preview" })).toBeVisible();
  await atRest(menu);
  const m = await standing(menu);
  expect(m.scrolls).toBe(true);
  expect(m.top).toBeCloseTo(EDGE, 0);
  expect(m.bottom).toBeCloseTo(340 - EDGE, 0);
  // The rows fade out where they go on, and only there; the glass under them does not.
  const rows = menu.locator("> .sq-menu-rows");
  const fades = () =>
    rows.evaluate((el) =>
      ["above", "below"].map((edge) => el.style.getPropertyValue(`--sq-fade-${edge}`)),
    );
  await expect.poll(fades).toEqual(["0px", "20px"]);
  expect(await rows.evaluate((el) => getComputedStyle(el).maskImage)).toContain("gradient");
  expect(await menu.evaluate((el) => getComputedStyle(el).maskImage)).toBe("none");
  // A row the keys come to is clear of the fade.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("ArrowDown");
    const row = await page.locator(":focus").boundingBox();
    const [, below = ""] = await fades();
    expect(row && row.y + row.height <= m.bottom - Number.parseFloat(below) + 1).toBe(true);
  }
  // The last row is reached: from the keyboard it scrolls into view, whole.
  await page.keyboard.press("End");
  await expect.poll(fades).toEqual(["20px", "0px"]);
  const last = menu.getByRole("menuitem", { name: "Move to Trash" });
  await expect(last).toBeFocused();
  const b = await last.boundingBox();
  expect(b && b.y >= m.top && b.y + b.height <= m.bottom).toBe(true);
});

test("Add to Collection with more collections than the window has room for stays beside its row and scrolls", async ({
  page,
}) => {
  await open(page, 220);
  const at = await pointNear(page, 110);
  await page.mouse.click(at.x, at.y, { button: "right" });
  const menu = cardMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Open in Preview" })).toBeVisible();
  await atRest(menu);
  await page.keyboard.press("End");
  const row = menu.getByRole("menuitem", { name: "Add to Collection" });
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowUp");
  await expect(row).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(submenu(page)).toBeVisible();
  await atRest(submenu(page));
  const m = await standing(menu);
  const s = await standing(submenu(page));
  const where = JSON.stringify({ m, s });
  expect(s.scrolls, where).toBe(true);
  expect(s.top, where).toBeCloseTo(EDGE, 0);
  expect(s.bottom, where).toBeCloseTo(220 - EDGE, 0);
  // Its edge lies over the first menu's by the two paddings of 6.
  expect(s.left >= m.right - 13 || s.right <= m.left + 13, where).toBe(true);
  await page.keyboard.press("End");
  const last = submenu(page).getByRole("menuitem", { name: "New Collection…" });
  await expect(last).toBeFocused();
  const b = await last.boundingBox();
  expect(b && b.y >= s.top && b.y + b.height <= s.bottom).toBe(true);
});

test("a collection's menu is whole from the middle and the bottom of the smallest window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 500 });
  await openStory(page, "app-collections--playground");
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(page.locator(".sq-collection-link").first()).toBeVisible();
  for (const y of [250, 470]) {
    const x = await page.evaluate((y) => {
      for (let x = 260; x < innerWidth - 4; x += 8) {
        if (document.elementFromPoint(x, y)?.closest(".sq-collection")) return x;
      }
      throw new Error("no collection there");
    }, y);
    await page.mouse.click(x, y, { button: "right" });
    const menu = menuNamed(page, /^Actions for /);
    await expect(menu).toBeVisible();
    await atRest(menu);
    const m = await standing(menu);
    expect(m.cut, `${x}, ${y}: ${JSON.stringify(m)}`).toEqual([]);
    expect(m.scrolls).toBe(false);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  }
});
