// Lane FF1: the Mac app's window appears when the page says its first screen is drawn
// (`HostServices.firstFrame`). For a library of several layout pages that is once the first page
// is laid out and drawn, not after the last: the later pages here wait until the test lets them in.
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const expect = baseExpect.configure({ timeout: 30_000 });

const told = (page: Page) => page.evaluate(() => window.__firstFrames ?? []);
const grid = (page: Page) =>
  page.evaluate(() => {
    const c = window.__squurlShell?.grid?.controller;
    return { rows: c?.rows.count ?? -1, total: c?.total ?? -1 };
  });
/** Where the first twelve cards sit, to see that later pages move none of them. */
const places = (page: Page) =>
  page.locator(".sq-grid-card[data-idx]").evaluateAll((cards) =>
    cards
      .map((c) => ({ idx: Number(c.getAttribute("data-idx")), r: c.getBoundingClientRect() }))
      .filter((c) => c.idx < 12)
      .sort((a, b) => a.idx - b.idx)
      .map(({ idx, r }) => `${idx} ${r.x},${r.y},${r.width}x${r.height}`),
  );

test("the first screen is told once the first page is drawn, with later pages to come", async ({
  page,
}) => {
  await openStory(page, "app-shell--first-page");
  await expect.poll(async () => (await told(page)).length).toBe(1);
  const [first] = await told(page);
  expect(first?.screen).toBe("library");
  expect(first?.rows).toBeGreaterThan(0);
  expect(first?.rows).toBeLessThan(first?.total ?? 0);
  // What the window shows then: the first page's cards, and no loading caption over them.
  await expect(page.locator(".sq-grid-card").first()).toBeVisible();
  await expect(page.locator(".sq-shell-loading")).toHaveCount(0);
  const before = await places(page);
  expect(before).toHaveLength(12);

  await page.evaluate(() => window.__releasePages?.());
  await expect.poll(async () => (await grid(page)).rows).toBe(first?.total);
  expect(await places(page)).toEqual(before);
  await expect(page.locator(".sq-shell-loading")).toHaveCount(0);
  expect(await told(page)).toHaveLength(1);
});
