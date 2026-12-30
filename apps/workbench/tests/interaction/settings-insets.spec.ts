import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Where things begin on the pages of Settings: a heading at the page's edge, what is in a card 16 px
// from the card's edges, on every page and in a narrow window.

const PAGES = ["General", "Capture", "Browser", "Agents", "Activity", "Tags", "About"];

/** How far in from its card each row's first and last thing stands, and how far in the headings do. */
const insets = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector(".sq-settings-main > *") as HTMLElement;
    const left = main.getBoundingClientRect().left;
    const seen = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && Number(getComputedStyle(el).opacity) > 0;
    };
    const text = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect();
    };
    const rows = [
      ...main.querySelectorAll(
        ".sq-settings-row, .sq-agents-row, .sq-agents-master, .sq-activity-head, .sq-activity-row, .sq-tags-row",
      ),
    ].filter(seen);
    return {
      headings: [...main.querySelectorAll("h1, h2, .sq-settings-lede")]
        .filter((el) => seen(el) && !el.closest(".sq-settings-panel, .sq-settings-about"))
        .map((el) => Math.round(text(el).left - left)),
      rows: rows.map((row) => {
        const card = (row.closest(".sq-settings-panel") as HTMLElement).getBoundingClientRect();
        const things = [...row.children].filter(seen).map((el) => el.getBoundingClientRect());
        return {
          of: row.textContent?.slice(0, 40),
          from: Math.round(Math.min(...things.map((r) => r.left)) - card.left),
          to: Math.round(card.right - Math.max(...things.map((r) => r.right))),
        };
      }),
    };
  });

for (const width of [1440, 720])
  test(`at ${width} every page of Settings has one inset`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openStory(page, "app-settings-in-app--worked");
    await page.keyboard.press("ControlOrMeta+,");
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings).toBeVisible();
    let rows = 0;
    for (const name of PAGES) {
      const link = settings.getByRole("link", { name, exact: true });
      if ((await link.count()) === 0) continue;
      await link.click();
      await expect(settings.getByRole("heading", { level: 1 })).toBeFocused();
      const at = await insets(page);
      expect(new Set(at.headings), name).toEqual(new Set([0]));
      for (const row of at.rows) {
        expect(row.from, `${name}: ${row.of}`).toBe(16);
        expect(row.to, `${name}: ${row.of}`).toBeGreaterThanOrEqual(16);
      }
      rows += at.rows.length;
    }
    expect(rows).toBeGreaterThan(12);
  });

for (const shortcut of ["off", "on"])
  test(`in a narrow window two controls stand under the row's words, the shortcut ${shortcut}`, async ({
    page,
  }) => {
    await openStory(page, `app-any-app-in-settings--${shortcut}`);
    const row = page.locator(".sq-settings-row").filter({ hasText: "Squurl from any app" });
    await expect(row).toBeVisible();
    for (const [width, under] of [
      [1440, false],
      [720, true],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      const box = async (what: string) => {
        const b = await row.locator(what).boundingBox();
        if (!b) throw new Error(`${what} is not drawn`);
        return b;
      };
      const words = await box(".sq-settings-row-text");
      const controls = await box(".sq-settings-actions");
      expect(controls.y >= words.y + words.height, `${width}`).toBe(under);
      // A title and two lines at most, where the words had a column of 128 px.
      if (under) expect(words.height).toBeLessThanOrEqual(48);
    }
  });
