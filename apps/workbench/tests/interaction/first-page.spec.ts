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

/** The scripts asked for once the shell stands in the page. */
async function scriptsAfterShell(page: Page, story: string): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    performance.setResourceTimingBufferSize(5000);
    const seen = new MutationObserver(() => {
      if (!document.querySelector(".sq-shell")) return;
      seen.disconnect();
      performance.mark("shell");
    });
    seen.observe(document, { childList: true, subtree: true });
  });
  await openStory(page, story);
  return () =>
    page.evaluate(() => {
      const from = performance.getEntriesByName("shell")[0]?.startTime ?? 0;
      return performance
        .getEntriesByType("resource")
        .filter((e) => e.startTime > from && /\.(js|mjs|tsx?)(\?|$)/.test(e.name))
        .map((e) => new URL(e.name).pathname.split("/").at(-1) ?? "");
    });
}

test("no other part of the interface is fetched before the first screen is drawn", async ({
  page,
}) => {
  // A library that never answers has no first screen, only the loading state: whatever is fetched
  // here would be fetched while a person waits for theirs. A part that stands in the shell from
  // the start says when it is wanted (`usePart`), and the preload does the rest.
  const waiting = await scriptsAfterShell(page, "app-shell--loading");
  await expect(page.locator(".sq-shell-loading")).toBeVisible();
  await page.evaluate(async () => {
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => setTimeout(r, 500));
  });
  expect(await waiting()).toEqual([]);

  // And once it is drawn they come by themselves.
  const drawn = await scriptsAfterShell(page, "app-shell--populated");
  await expect.poll(async () => (await drawn()).length).toBeGreaterThan(4);
});

test("Settings opens while the library is still loading, and brings its own part", async ({
  page,
}) => {
  await openStory(page, "app-shell--loading");
  await expect(page.locator(".sq-shell-loading")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+,");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
});

test("a page whose part cannot be fetched says so, and opens once it can", async ({ page }) => {
  let refused = 0;
  const part = /\/CollectionsView-[^/]*\.js/;
  await page.route(part, (route) => {
    refused += 1;
    return route.abort();
  });
  await openStory(page, "app-shell--populated");
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("This page could not be opened");
  expect(refused).toBeGreaterThan(0);
  await page.unroute(part);
  await expect(page.getByRole("list", { name: "Collections" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
