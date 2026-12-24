import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// ← and → go from save to save whatever the save is: one of every kind and of every odd shape
// (src/shell/EveryKind.stories.tsx), in Sort, in the focused view and in Rediscover, which share
// the stage. A stage that keeps the key for itself leaves a person stuck there.

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 1200, height: 780 } });

const save = (page: Page) => page.locator(".sq-morph");
const count = (page: Page) => page.locator(".sq-focus-count");
const names = (page: Page) => page.evaluate(() => window.__everyKind?.names ?? []);
const label = async (page: Page) => (await save(page).getAttribute("aria-label")) ?? "";

/** Opens the newest save from its card. */
async function openFirst(page: Page): Promise<void> {
  await openStory(page, "app-every-kind--inbox");
  await page.locator(".sq-grid [data-idx='0']").focus();
  await page.keyboard.press("Enter");
  await expect(count(page)).toHaveText(/^1 of /);
}
/** Goes on to the save named. */
async function goTo(page: Page, name: string): Promise<void> {
  for (let i = 0; i < 20 && (await label(page)) !== name; i++) {
    const was = await count(page).textContent();
    await page.keyboard.press("j");
    await expect(count(page)).not.toHaveText(was ?? "");
  }
  await expect(save(page)).toHaveAttribute("aria-label", name);
}

test("→ walks through Sort to its end, and ← back to the first", async ({ page }) => {
  await openStory(page, "app-every-kind--inbox");
  const all = await names(page);
  expect(all).toHaveLength(14);
  await page.keyboard.press("Meta+Shift+i");
  await expect(page.locator(".sq-shell")).toHaveAttribute("data-sort", "save");
  const end = page.locator(".sq-sort-end");
  const seen = [await label(page)];
  while (seen.length < all.length) {
    await page.keyboard.press("ArrowRight");
    await expect(save(page), `→ on "${seen.at(-1)}"`).not.toHaveAttribute(
      "aria-label",
      seen.at(-1) as string,
    );
    seen.push(await label(page));
  }
  expect(new Set(seen).size).toBe(all.length);
  await expect(end).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(end).toBeVisible();
  for (const name of seen.toReversed()) {
    await page.keyboard.press("ArrowLeft");
    await expect(save(page), `← to "${name}"`).toHaveAttribute("aria-label", name);
  }
});

test("→ walks through the focused view to the last save, and ← back", async ({ page }) => {
  await openFirst(page);
  const { length } = await names(page);
  for (let i = 2; i <= length; i++) {
    const from = await label(page);
    await page.keyboard.press("ArrowRight");
    await expect(count(page), `→ on "${from}"`).toHaveText(`${i} of ${length}`);
  }
  for (let i = length - 1; i >= 1; i--) {
    const from = await label(page);
    await page.keyboard.press("ArrowLeft");
    await expect(count(page), `← on "${from}"`).toHaveText(`${i} of ${length}`);
  }
});

test("→ walks through Rediscover to the end of each set, and ← back", async ({ page }) => {
  await openStory(page, "app-every-kind--old");
  await page.keyboard.press("Shift+Meta+r");
  const end = page.locator(".sq-rediscover-end");
  const another = end.getByRole("button", { name: /^Another/ });
  const seen: string[] = [];
  // A day holds three of so few: one set after another, until most have been met.
  for (let set = 1; set <= 3; set++) {
    for (let i = 1; i <= 3; i++) {
      await expect(count(page), `→ on "${seen.at(-1)}"`).toHaveText(`${i} of 3`);
      seen.push(await label(page));
      await page.keyboard.press("ArrowRight");
    }
    await expect(end, `→ on "${seen.at(-1)}"`).toBeVisible();
    for (let i = 3; i >= 1; i--) {
      await page.keyboard.press("ArrowLeft");
      await expect(count(page)).toHaveText(`${i} of 3`);
    }
    for (let i = 1; i <= 3; i++) await page.keyboard.press("j");
    await expect(end).toBeVisible();
    if (set < 3) await another.click();
  }
  expect(new Set(seen).size).toBe(9);
  // The label says why it came, after its name.
  expect(seen.filter((name) => name.startsWith("Whole page of a site"))).toHaveLength(1);
});

test("a tall picture moves with ↓, and once it is wider than the stage with → too", async ({
  page,
}) => {
  await openFirst(page);
  await goTo(page, "Whole page of a site");
  const at = async () => {
    const box = await page.locator(".sq-morph-image").boundingBox();
    return { x: Math.round(box?.x ?? 0), y: Math.round(box?.y ?? 0) };
  };
  const before = await at();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await at()).y).toBeLessThan(before.y);
  // Twice as large as the picture is: wider than the stage.
  for (let i = 0; i < 4; i++) await page.keyboard.press("Meta+=");
  const wide = await at();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await at()).x).toBeLessThan(wide.x);
  await expect(save(page)).toHaveAttribute("aria-label", "Whole page of a site");
});

test("a PDF looked at closely lets → by until its page is wider than the stage", async ({
  page,
}) => {
  await openFirst(page);
  await goTo(page, "Brand book");
  const pages = page.locator(".sq-pdf");
  await expect(pages).toHaveAttribute("data-up", "true");
  const across = () => pages.evaluate((el) => el.scrollLeft);
  const room = () => pages.evaluate((el) => el.scrollWidth - el.clientWidth);
  while ((await room()) <= 1) await page.keyboard.press("Meta+=");
  const was = await across();
  await page.keyboard.press("ArrowRight");
  await expect.poll(across).toBeGreaterThan(was);
  await expect(save(page)).toHaveAttribute("aria-label", "Brand book");
  while ((await room()) > 1) await page.keyboard.press("Meta+-");
  await expect(page.getByRole("button", { name: "Fit", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.keyboard.press("ArrowRight");
  await expect(save(page)).not.toHaveAttribute("aria-label", "Brand book");
});
