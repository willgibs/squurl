import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A line of Activity opens the items it speaks of (packages/app/src/shell/ActivityHead.tsx).

const LIVE = "app-agents-at-work--live";
const cards = (page: Page) => page.locator(".sq-shell-grid .sq-grid-card");
const line = (page: Page, words: string) =>
  page.locator(".sq-activity-page").getByRole("button", { name: words, exact: true });
const head = (page: Page) => page.locator(".sq-shell-head");
const title = (page: Page, words: string) =>
  page.getByRole("heading", { level: 1, name: `Activity / ${words}` });

/** An app does these, and Settings opens on Activity. */
async function done(page: Page): Promise<string[]> {
  const ids = await page.evaluate(async () => {
    const agent = window.__agentsMock?.app("Claude Desktop");
    if (!agent) throw new Error("no mock");
    const { rows } = await agent.call("items.query", { limit: 30 });
    const items = rows.map((r) => r[0]);
    await agent.call("tags.add", { itemIds: items.slice(0, 9), name: "wayfinding" });
    await agent.call("collections.create", { name: "Stations" });
    await agent.call("items.trash", { ids: items.slice(20, 23) });
    return items;
  });
  await page.keyboard.press("ControlOrMeta+,");
  await page.locator(".sq-settings").getByRole("link", { name: "Activity" }).click();
  await expect(line(page, "Tagged 9 items with wayfinding")).toBeVisible();
  return ids;
}
const tagged = (page: Page) =>
  page.evaluate(async () => {
    const agent = window.__agentsMock?.app("Claude Desktop");
    const { tags } = (await agent?.call("tags.list", {})) ?? { tags: [] };
    return tags.find((t) => t.name === "wayfinding")?.itemCount ?? 0;
  });

test.beforeEach(({ page }) => openStory(page, LIVE));

test("the keys open a line's items and go back to the line", async ({ page }) => {
  await done(page);
  await expect(
    page.locator(".sq-activity-page").getByText("Created collection Stations"),
  ).toBeVisible();
  // What speaks of no items is no button: the read and the new collection.
  await expect(page.locator(".sq-activity-open")).toHaveCount(2);

  await line(page, "Moved 3 items to Trash").focus();
  for (let n = 0; n < 6; n++) {
    await page.keyboard.press("Tab");
    if (
      await line(page, "Tagged 9 items with wayfinding").evaluate(
        (e) => e === document.activeElement,
      )
    )
      break;
  }
  await expect(line(page, "Tagged 9 items with wayfinding")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title(page, "Tagged 9 items with wayfinding")).toBeVisible();
  await expect(cards(page)).toHaveCount(9);
  await expect(head(page)).toContainText("9 items");
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-shell-grid")))
    .toBe(true);

  await head(page).getByRole("button", { name: "Activity", exact: true }).click();
  await expect(line(page, "Tagged 9 items with wayfinding")).toBeFocused();
});

test("its Undo takes all of it back, and Cmd+Z does it again", async ({ page }) => {
  await done(page);
  await line(page, "Tagged 9 items with wayfinding").click();
  await expect(cards(page)).toHaveCount(9);
  expect(await tagged(page)).toBe(9);
  await head(page).getByRole("button", { name: "Undo: Tagged 9 items with wayfinding" }).click();
  await expect(head(page).getByText("Undone", { exact: true })).toBeVisible();
  expect(await tagged(page)).toBe(0);
  // They are the same items still.
  await expect(cards(page)).toHaveCount(9);
  await cards(page).first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => tagged(page)).toBe(9);
  await expect(head(page).getByRole("button", { name: /^Undo/ })).toBeVisible();
});

test("items that are away are said, and shown where they all are", async ({ page }) => {
  const ids = await done(page);
  await line(page, "Tagged 9 items with wayfinding").click();
  await expect(cards(page)).toHaveCount(9);
  await page.evaluate(
    async (away) => {
      const agent = window.__agentsMock?.app("Cursor");
      await agent?.call("items.trash", { ids: away as never });
    },
    ids.slice(0, 2),
  );
  await expect(cards(page)).toHaveCount(7);
  await expect(head(page)).toContainText("7 items · 2 in the Trash");
  await page.evaluate(
    async (away) => {
      const agent = window.__agentsMock?.app("Cursor");
      await agent?.call("items.trash", { ids: away as never });
    },
    ids.slice(2, 9),
  );
  await expect(page.getByText("No items left here")).toBeVisible();
  await expect(head(page)).toContainText("9 in the Trash");
  await page.getByRole("button", { name: "Back to Activity" }).click();
  await line(page, "Moved 3 items to Trash").click();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByRole("link", { name: /^Trash/ })).toHaveAttribute("aria-current", "page");
});

test("words search within a line's items, and without its chip it is the library again", async ({
  page,
}) => {
  await done(page);
  await line(page, "Tagged 9 items with wayfinding").click();
  await expect(cards(page)).toHaveCount(9);
  await expect(page.getByRole("button", { name: /Keep/ })).toHaveCount(0);
  await page.getByRole("searchbox").first().fill("zzzz");
  await expect(page.getByText("No results")).toBeVisible();
  await expect(title(page, "Tagged 9 items with wayfinding")).toBeVisible();
  await page.getByRole("searchbox").first().fill("");
  await expect(cards(page)).toHaveCount(9);
  await page
    .getByRole("button", { name: "Activity: Tagged 9 items with wayfinding. Remove" })
    .click();
  await expect(head(page)).toHaveCount(0);
  await expect.poll(() => cards(page).count()).toBeGreaterThan(9);
});

test("a line of the agents popover opens its items too", async ({ page }) => {
  await done(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-settings")).toHaveCount(0);
  await page.locator("#sq-agents-capsule, #sq-agents-button").first().click();
  await page
    .locator(".sq-shell-agents-pop")
    .getByRole("button", { name: "Tagged 9 items with wayfinding", exact: true })
    .click();
  await expect(title(page, "Tagged 9 items with wayfinding")).toBeVisible();
  await expect(cards(page)).toHaveCount(9);
  await expect(page.locator(".sq-shell-agents-pop")).toHaveCount(0);
});
