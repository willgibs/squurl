import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// "Show Only These" (round 14, R14-1 A, w10 and w11): the collection's line offers the chip
// "From <App>", which holds the one session's saves; the line's words change; × brings back the
// collection. On the mock core (App/Agents at work › Live).

const LIVE = "app-agents-at-work--live";
const named = (app: string) =>
  `${String.fromCodePoint(0x2068)}${app}${String.fromCodePoint(0x2069)}`;
const row = (page: Page, name: string) =>
  page.locator(".sq-shell-rail a").filter({ hasText: name });
const line = (page: Page) => page.locator(".sq-shell-view-line");
const input = (page: Page) => page.locator("input[aria-label='Search this view']");
const only = (page: Page) => line(page).getByRole("button", { name: "Show Only These" });
const fromChip = (page: Page) => page.locator(".sq-search .sq-shell-search-chip .sq-agent-mark");
const remove = (page: Page) => page.getByRole("button", { name: /^From: .*\. Remove$/ });
const shown = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    if (!ctl) return [] as string[];
    return Array.from({ length: ctl.rows.count }, (_, i) => String(ctl.rows.idAt(i)));
  });

/** The app adds `counts` new saves to Interiors, one call each, all in one session. */
async function adds(page: Page, app: string, counts: number[]): Promise<void> {
  await page.evaluate(
    async ([app, counts]) => {
      const c = window.__agentsMock?.app(app);
      if (!c) throw new Error("No story");
      const { collections } = await c.call("collections.list", {});
      const id = collections.find((x) => x.name === "Interiors")?.id;
      if (!id) throw new Error("No Interiors");
      const there = await c.call("items.query", { filter: { collectionIds: [id] } });
      const kept = new Set(there.rows.map((r) => r[0]));
      const free = (await c.call("items.query", {})).rows
        .map((r) => r[0])
        .filter((x) => !kept.has(x));
      let batchId: string | undefined;
      for (const n of counts) {
        const r = await c.call(
          "collections.addItems",
          { id, itemIds: free.splice(0, n) },
          batchId ? { batchId: batchId as never } : {},
        );
        if (!batchId) {
          const h = await c.call("history.list", {});
          batchId = h.activities.find((a) => a.id === r.activityId)?.batchId;
        }
      }
    },
    [app, counts] as const,
  );
}

/** The app's five quiet seconds pass on the page's clock: its capsule goes. */
async function idle(page: Page): Promise<void> {
  await page.clock.runFor(5100);
  await expect(page.locator(".sq-agent-capsule")).toHaveCount(0);
}

async function opened(page: Page, counts: number[]): Promise<void> {
  // Wide enough that the chips beside the words do not fold behind "+N".
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.clock.install();
  await openStory(page, LIVE);
  await page.evaluate(() => void window.__agentsMock?.app("Claude Desktop"));
  await adds(page, "Claude Desktop", counts);
  // While the app works its capsule keeps the search narrow and the chip folds behind "+1":
  // the five seconds after its last command pass on the page's clock, not the test's.
  await idle(page);
  await expect(row(page, "Interiors").locator(".sq-shell-rail-dot")).not.toHaveAttribute(
    "data-working",
    "",
  );
  await row(page, "Interiors").click();
  await expect(row(page, "Interiors")).toHaveAttribute("aria-current", "page");
  await expect(only(page)).toBeVisible();
}

test("Show only these gives the chip beside In Interiors and only the session's saves; the line says so; × brings the collection back", async ({
  page,
}) => {
  await opened(page, [2, 3]);
  const all = await shown(page);
  expect(all.length).toBeGreaterThan(5);
  await only(page).click();
  await expect(fromChip(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "In Interiors. Remove" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: `From: ${named("Claude Desktop")}. Remove` }),
  ).toBeVisible();
  await expect.poll(async () => (await shown(page)).length).toBe(5);
  expect((await shown(page)).every((id) => all.includes(id))).toBe(true);
  await expect(line(page)).toHaveText(
    `${named("Claude Desktop")} added these 5 items just now.Undo`,
  );
  await expect(only(page)).toHaveCount(0);
  // The chip's tooltip: the line's count and the time of day.
  await fromChip(page).hover();
  await expect(page.locator(".sq-tooltip")).toHaveText(
    new RegExp(`^The 5 items ${named("Claude Desktop")} added at \\d{1,2}:\\d{2}`),
  );
  await remove(page).click();
  await expect(fromChip(page)).toHaveCount(0);
  await expect.poll(() => shown(page)).toEqual(all);
  await expect(line(page)).toContainText("added 5 items here just now.");
  await expect(only(page)).toBeVisible();
});

test("one session of one item words the line in the singular; a double click adds one chip", async ({
  page,
}) => {
  await opened(page, [1]);
  await only(page).dblclick();
  await expect(fromChip(page)).toHaveCount(1);
  await expect(line(page)).toHaveText(`${named("Claude Desktop")} added this item just now.Undo`);
  await expect.poll(async () => (await shown(page)).length).toBe(1);
});

test("by keyboard: the button comes before Undo, a held Return adds one chip and focus goes to the grid; × by keyboard keeps focus", async ({
  page,
  browserName,
}) => {
  await opened(page, [2, 3]);
  await line(page).getByRole("button", { name: "Undo" }).focus();
  // WebKit, as Safari, reaches buttons with Option+Tab.
  await page.keyboard.press(browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
  await expect(only(page)).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(fromChip(page)).toHaveCount(1);
  await expect(only(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-shell-grid")))
    .toBe(true);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await remove(page).focus();
  await page.keyboard.press("Enter");
  await expect(fromChip(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName ?? "BODY"))
    .not.toBe("BODY");
  await expect(only(page)).toBeVisible();
});

test("a tag chip narrows the batch", async ({ page }) => {
  await opened(page, [2, 3]);
  await only(page).click();
  await expect.poll(async () => (await shown(page)).length).toBe(5);
  const some = (await shown(page)).slice(0, 2);
  await page.evaluate(async (ids) => {
    await window.__agentsMock?.app("Claude Desktop").call("tags.add", {
      itemIds: ids as never,
      name: "pair",
    });
  }, some);
  // The app's capsule narrows the search while it works: let it stop first.
  await idle(page);
  await input(page).fill("tag:pair");
  await page.locator(".sq-shell-suggest").getByRole("option", { name: /pair/ }).waitFor();
  await input(page).press("Enter");
  await expect(page.getByRole("button", { name: "Tag: pair. Remove" })).toBeVisible();
  await expect.poll(async () => (await shown(page)).length).toBe(2);
});

test("Backspace in empty words removes the chip with the others", async ({ page }) => {
  await opened(page, [2]);
  await only(page).click();
  await expect(fromChip(page)).toBeVisible();
  await input(page).focus();
  await page.keyboard.press("Backspace");
  await expect(fromChip(page)).toHaveCount(0);
});

test("Undo on the line under the chip ends at No results, and Clear search leaves", async ({
  page,
}) => {
  await opened(page, [2, 3]);
  await only(page).click();
  await expect.poll(async () => (await shown(page)).length).toBe(5);
  await line(page).getByRole("button", { name: "Undo" }).click();
  await expect(line(page)).toHaveCount(0);
  await expect(page.getByText("No results", { exact: true })).toBeVisible();
  await expect(fromChip(page)).toBeVisible();
  await page.locator(".sq-shell-state").getByRole("button", { name: "Clear Search" }).click();
  await expect(fromChip(page)).toHaveCount(0);
});

test("the chip's tooltip counts up with the line while the session adds more, and reads its newest time", async ({
  page,
}) => {
  await opened(page, [2, 3]);
  await only(page).click();
  await expect(fromChip(page)).toBeVisible();
  const tip = page.locator(".sq-tooltip");
  await fromChip(page).hover();
  await expect(tip).toHaveText(new RegExp(`^The 5 items ${named("Claude Desktop")} added at `));
  const before = (await tip.textContent()) ?? "";
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
  // An hour on, the same session adds two more to Interiors.
  await page.clock.runFor(61 * 60_000);
  await page.evaluate(async () => {
    const c = window.__agentsMock?.app("Claude Desktop");
    if (!c) throw new Error("No story");
    const { collections } = await c.call("collections.list", {});
    const id = collections.find((x) => x.name === "Interiors")?.id;
    if (!id) throw new Error("No Interiors");
    const batchId = (await c.call("history.list", {})).activities.find((a) => a.batchId)?.batchId;
    const there = new Set(
      (await c.call("items.query", { filter: { collectionIds: [id] } })).rows.map((r) => r[0]),
    );
    const free = (await c.call("items.query", {})).rows
      .map((r) => r[0])
      .filter((x) => !there.has(x));
    await c.call("collections.addItems", { id, itemIds: free.slice(0, 2) }, { batchId } as never);
  });
  await idle(page);
  await expect(line(page)).toContainText("added these 7 items");
  await fromChip(page).hover();
  await expect(tip).toHaveText(new RegExp(`^The 7 items ${named("Claude Desktop")} added at `));
  expect(await tip.textContent()).not.toBe(before.replace("The 5 items", "The 7 items"));
});
