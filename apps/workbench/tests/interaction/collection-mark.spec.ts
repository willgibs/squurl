import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A collection an agent app changed (round 12, board 1, option A, w7 to w9), on the mock core
// (App/Agents at work › Live): the dot on its rail row and the line inside it, with Undo.

const LIVE = "app-agents-at-work--live";
const named = (app: string) =>
  `${String.fromCodePoint(0x2068)}${app}${String.fromCodePoint(0x2069)}`;

const row = (page: Page, name: string) =>
  page.locator(".sq-shell-rail a").filter({ hasText: name });
const line = (page: Page) => page.locator(".sq-shell-view-line");
const calls = async (page: Page, command: string) =>
  ((await page.evaluate(() => window.__agentsMock?.calls())) ?? []).filter((c) => c === command);
const history = async (page: Page) =>
  (await page.evaluate(() => window.__agentsMock?.history())) ?? [];

/** The app adds `counts` new saves to Interiors, each count one call, all in one session. */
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

/** Pauses the page's clock a second ahead (a stall may pass that second: try again). */
async function pauseAhead(page: Page): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const t0 = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(t0 + 1000);
      return;
    } catch (error) {
      if (attempt >= 5 || !String(error).includes("fast-forward to the past")) throw error;
    }
  }
}

/** The app adds, then stops: five seconds after its last command it no longer works. */
async function addsAndStops(page: Page, counts: number[]): Promise<void> {
  await page.clock.install();
  await openStory(page, LIVE);
  await page.evaluate(() => void window.__agentsMock?.app("Claude Desktop"));
  await pauseAhead(page);
  await adds(page, "Claude Desktop", counts);
  const dot = row(page, "Interiors").locator(".sq-shell-rail-dot");
  await expect(dot).toHaveAttribute("data-working", "");
  await expect(dot).toHaveAccessibleName(`${named("Claude Desktop")} is working here`);
  await page.clock.runFor(5100);
  await page.clock.resume();
  await expect(dot).not.toHaveAttribute("data-working");
}

test("the dot is Ember while the app works, neutral after, and goes when the collection opens; the line goes on leaving", async ({
  page,
}) => {
  await addsAndStops(page, [3]);
  const dot = row(page, "Interiors").locator(".sq-shell-rail-dot");
  await expect(dot).toHaveAccessibleName(`Changed by ${named("Claude Desktop")}`);
  await expect(row(page, "Motion").locator(".sq-shell-rail-dot")).toHaveCount(0);
  await row(page, "Interiors").click();
  await expect(row(page, "Interiors")).toHaveAttribute("aria-current", "page");
  await expect(dot).toHaveCount(0);
  await expect(line(page)).toHaveText(
    `${named("Claude Desktop")} added 3 items here just now.Show only theseUndo`,
  );
  await row(page, "Motion").click();
  await expect(line(page)).toHaveCount(0);
  await row(page, "Interiors").click();
  await expect(row(page, "Interiors")).toHaveAttribute("aria-current", "page");
  await expect(line(page)).toHaveCount(0);
  await expect(dot).toHaveCount(0);
});

test("a collection opened from the command palette loses its dot and shows the line", async ({
  page,
}) => {
  await addsAndStops(page, [2]);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await page.keyboard.type("Interiors");
  const option = palette
    .getByRole("listbox", { name: "Results" })
    .getByRole("group", { name: "Collections" })
    .getByRole("option", { name: /Interiors/ });
  await option.click();
  await expect(row(page, "Interiors")).toHaveAttribute("aria-current", "page");
  await expect(row(page, "Interiors").locator(".sq-shell-rail-dot")).toHaveCount(0);
  await expect(line(page)).toHaveText(
    `${named("Claude Desktop")} added 2 items here just now.Show only theseUndo`,
  );
});

test("Undo on the line undoes each addition it counts once, also on a double click; Cmd+Z brings the items back", async ({
  page,
}) => {
  await addsAndStops(page, [2, 3]);
  await row(page, "Interiors").click();
  await expect(line(page)).toContainText("added 5 items here just now.");
  await line(page).getByRole("button", { name: "Undo" }).dblclick();
  await expect(line(page)).toHaveCount(0);
  expect(await calls(page, "history.undo")).toHaveLength(2);
  const added = async () =>
    (await history(page)).filter((a) => a.command === "collections.addItems");
  expect(await added()).toEqual([
    { command: "collections.addItems", undone: true },
    { command: "collections.addItems", undone: true },
  ]);
  // The undo is the person's own change, on the window's undo log.
  await page.locator(".sq-grid-card").first().waitFor();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await added()).map((a) => a.undone)).toEqual([false, false]);
});

test("a held Return on the line's Undo sends it once and opens nothing; focus goes to the grid as the line goes", async ({
  page,
}) => {
  await addsAndStops(page, [2, 3]);
  await row(page, "Interiors").click();
  const undo = line(page).getByRole("button", { name: "Undo" });
  await undo.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(line(page)).toHaveCount(0);
  expect(await calls(page, "history.undo")).toHaveLength(2);
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-shell-grid")))
    .toBe(true);
  // The held Return opened nothing on the way.
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
