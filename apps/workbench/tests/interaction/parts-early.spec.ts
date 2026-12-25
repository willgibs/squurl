// What the window hears and shows before a part that belongs to it is here (packages/app/src/shell/
// parts.ts): what agents did, a missing file and a request to pair wait for `after`, and an empty
// library's first screen for `startPart`. Each part is held back here, so that first moment is there
// however quick the machine is.
import { expect as baseExpect, type Page, test } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 30_000 });
const AFTER = /\/after-[^/]*\.js/;
const START = /\/startPart-[^/]*\.js/;

/** Holds a part back until the answer is called, which then waits for the first loads to be done. */
async function hold(page: Page, part: RegExp): Promise<() => Promise<void>> {
  let letGo = () => {};
  let asked = 0;
  const held = new Promise<void>((r) => {
    letGo = r;
  });
  await page.route(part, async (route) => {
    asked += 1;
    await held;
    await route.continue();
  });
  return async () => {
    await expect.poll(() => asked).toBe(1);
    letGo();
    await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  };
}

/** The story with a part held back, for which `openStory` would wait. */
async function open(page: Page, story: string, width = 1280): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await page.goto(`/iframe.html?id=${story}&viewMode=story&globals=scheme:light`);
}
const drawn = (page: Page) => expect(page.locator(".sq-grid-card").first()).toBeVisible();
const frames = (page: Page, n = 10) =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise((r) => requestAnimationFrame(r));
  }, n);

/** An agent adds three items to Interiors. */
const addsThree = (page: Page) =>
  page.evaluate(async () => {
    const c = window.__agentsMock?.app("Claude Desktop");
    if (!c) throw new Error("No story");
    const { collections } = await c.call("collections.list", {});
    const id = collections.find((x) => x.name === "Interiors")?.id;
    if (!id) throw new Error("No Interiors");
    const there = await c.call("items.query", { filter: { collectionIds: [id] } });
    const kept = new Set(there.rows.map((r) => r[0]));
    const free = (await c.call("items.query", {})).rows.map((r) => r[0]);
    await c.call("collections.addItems", {
      id,
      itemIds: free.filter((x) => !kept.has(x)).slice(0, 3),
    });
  });
const interiors = (page: Page) => page.locator(".sq-shell-rail a").filter({ hasText: "Interiors" });

test("what an agent did before the marks are here shows as if they had been", async ({ page }) => {
  const letGo = await hold(page, AFTER);
  await open(page, "app-agents-at-work--live");
  await drawn(page);
  await addsThree(page);
  const row = interiors(page);
  await frames(page);
  await expect(row.locator(".sq-shell-rail-dot")).toHaveCount(0);

  await letGo();
  await expect(row.locator(".sq-shell-rail-dot")).toBeVisible();
  await row.click();
  await expect(page.locator(".sq-shell-view-line")).toContainText("added 3 items here");
});

test("a collection opened before the marks are here has its line as they come", async ({
  page,
}) => {
  const letGo = await hold(page, AFTER);
  await open(page, "app-agents-at-work--live");
  await drawn(page);
  await addsThree(page);
  await interiors(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Interiors" })).toBeVisible();
  await frames(page);
  const line = page.locator(".sq-shell-view-line");
  await expect(line).toHaveCount(0);

  await letGo();
  await expect(line).toContainText("added 3 items here");
  // As any other: it goes with the visit.
  await page.getByRole("link", { name: "All", exact: true }).click();
  await interiors(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Interiors" })).toBeVisible();
  await expect(line).toHaveCount(0);
});

test("a file found missing says so for a card drawn before anyone could ask", async ({ page }) => {
  const letGo = await hold(page, AFTER);
  await open(page, "app-missing-file--three-missing");
  await drawn(page);
  await frames(page);
  const asked = () => page.evaluate(() => (window.__missingFiles?.asked ?? []).flat().map(String));
  expect(await asked()).toEqual([]);
  const missing = page.locator(".sq-grid-card[data-missing]");
  await expect(missing).toHaveCount(0);

  await letGo();
  await expect(missing).toHaveCount(3);
  // Each of the saves was asked about once, however it came to be asked about.
  const ids = await asked();
  expect(new Set(ids).size).toBe(ids.length);
});

test("a request to pair that waits is put to the person once its code is here", async ({
  page,
}) => {
  const letGo = await hold(page, AFTER);
  await open(page, "app-pairing--request");
  await drawn(page);
  await frames(page);
  const panel = page.getByRole("alertdialog", { name: /wants to connect$/ });
  await expect(panel).toHaveCount(0);
  await letGo();
  await expect(panel).toBeVisible();
});

/** Notes what the start shows, and where, as the shell says its first screen is in the page. */
async function noteFirst(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const look = () => {
      const start = document.querySelector(".sq-shell-start");
      return [
        ...(start?.querySelectorAll(
          ".sq-shell-start-mark svg, .sq-shell-start-title, .sq-shell-start-text, .sq-shell-start-ways button",
        ) ?? []),
      ].map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { words: el.textContent, at: [x, y, width, height].map((n) => Math.round(n * 10)) };
      });
    };
    const first: { name: string; saw: ReturnType<typeof look> }[] = [];
    Object.assign(window, { __first: first, __look: look });
    const mark = performance.mark.bind(performance);
    performance.mark = (name, options) => {
      if (name.startsWith("first-screen")) first.push({ name, saw: look() });
      return mark(name, options);
    };
  });
}
type Seen = { words: string | null; at: number[] }[];
const first = (page: Page) =>
  page.evaluate(() => (window as unknown as { __first: { name: string; saw: Seen }[] }).__first);
const now = (page: Page) =>
  page.evaluate(() => (window as unknown as { __look: () => Seen }).__look());

for (const width of [1280, 720]) {
  test(`an empty library's first screen stands whole from its first frame, ${width} wide`, async ({
    page,
  }) => {
    await noteFirst(page);
    const letGo = await hold(page, START);
    await open(page, "app-first-launch--empty", width);
    await expect(page.locator(".sq-shell")).toHaveCount(1);
    // While the start is on its way there is no first screen, so the app shows no window.
    await frames(page, 30);
    expect(await first(page)).toEqual([]);

    await letGo();
    const seen = await first(page);
    expect(seen.map((s) => s.name)).toEqual(["first-screen", "first-screen-frame"]);
    expect(seen[0]?.saw.map((s) => s.words)).toEqual([
      "",
      "Start your library",
      expect.stringContaining("Drop pictures"),
      ...(await page.locator(".sq-shell-start-ways button").allTextContents()),
    ]);
    // And nothing of it has moved or changed since.
    expect(seen[1]?.saw).toEqual(seen[0]?.saw);
    expect(await now(page)).toEqual(seen[0]?.saw);
  });
}

test("a library with something in it does not wait for the start", async ({ page }) => {
  const letGo = await hold(page, START);
  await noteFirst(page);
  await open(page, "app-shell--populated");
  await expect.poll(async () => (await first(page)).length).toBe(2);
  await letGo();
});
