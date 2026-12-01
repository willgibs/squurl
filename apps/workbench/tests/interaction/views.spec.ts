import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The library's views (board R11-2, as chosen): Unsorted lists the saves in no collection.

// Every step waits on a condition; these limits only bound a hang on a loaded machine.
test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ viewport: { width: 1280, height: 800 } });

const card = (page: Page, idx: number) =>
  page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);

async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}

/** The grid's total and the kind and view count of each loaded card, from the grid itself. */
async function shown(page: Page): Promise<{ total: number; kinds: string[]; views: number[] }> {
  return page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const items = [...Array(ctl?.rows.count ?? 0).keys()].map((i) => ctl?.record(i));
    const loaded = items.filter((r) => r !== undefined);
    return {
      total: ctl?.total ?? -1,
      kinds: loaded.map((r) => r.kind),
      views: loaded.map((r) => r.viewCount),
    };
  });
}

test("Unsorted lists only items in no collection; one added to a collection leaves it", async ({
  page,
}) => {
  await openStory(page, "app-views--unsorted-open");
  await settle(page);
  await expect(page.getByText("Saves that are in no collection yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Unsorted" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const loose = await page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    const ids = [...Array(ctl?.rows.count ?? 0).keys()].map((i) => ctl?.record(i));
    return { total: ctl?.total ?? -1, inSome: ids.filter((r) => r?.collectionIds.length) };
  });
  expect(loose.total).toBeGreaterThan(0);
  expect(loose.inSome).toEqual([]);
  const first = await card(page, 0).getAttribute("aria-label");
  await page.evaluate(async () => {
    const m = window.__viewsMock;
    const ctl = window.__squurlShell?.grid?.controller;
    if (!m || !ctl) throw new Error("no story hooks");
    const { collections } = await m.client.call("collections.list", {});
    const into = collections[0];
    if (!into) throw new Error("no collection");
    await m.client.call("collections.addItems", { id: into.id, itemIds: [ctl.rows.idAt(0)] });
  });
  await expect.poll(async () => (await shown(page)).total).toBe(loose.total - 1);
  await expect(card(page, 0)).not.toHaveAttribute("aria-label", first ?? "");
});
