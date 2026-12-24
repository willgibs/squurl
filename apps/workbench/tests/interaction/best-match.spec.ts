import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A search with words starts in Best Match, an order that belongs to the search: it stands first in
// the View menu while there are words, and the window's own order is left as it was.

const input = (page: Page) => page.locator("input[aria-label='Search this view']");
const orders = (page: Page) =>
  page.locator(".sq-shell-view-menu [role='group']").first().getByRole("menuitemradio");
const order = (page: Page, name: string) =>
  page.locator(".sq-shell-view-menu").getByRole("menuitemradio", { name, exact: true });
const view = (page: Page) => page.getByRole("button", { name: "View", exact: true });
/** Opens the View menu. One that is still closing holds the same rows, so the button says when. */
async function openView(page: Page): Promise<void> {
  await view(page).click();
  await expect(view(page)).toHaveAttribute("aria-expanded", "true");
}

/** The rows' titles, in the grid's order. */
const shown = (page: Page) =>
  page.evaluate(async () => {
    const ctl = window.__squurlShell?.grid?.controller;
    const client = window.__colorMock?.client;
    if (!ctl || !client) return [];
    const ids = Array.from({ length: ctl.rows.count }, (_, i) => ctl.rows.idAt(i) as never);
    const { items } = await client.call("items.get", { ids: ids.slice(0, 50) });
    return items.map((i) => i.title ?? "");
  });
const stored = (page: Page) =>
  page.evaluate(() => window.__storyPreferencesKept?.initial["library.order"] ?? null);

/** Three notes, saved so that the newest is none of what "carq" means; their ids by title. */
async function open(page: Page): Promise<Record<string, string>> {
  await openStory(page, "app-color--plain");
  return page.evaluate(async () => {
    const ids: Record<string, string> = {};
    for (const title of ["Carq", "Carqved", "Carqds"]) {
      const { outcomes } = (await window.__colorMock?.client.call("items.add", {
        inputs: [{ kind: "note", text: `about ${title.length}`, title }],
      })) ?? { outcomes: [] };
      const [added] = outcomes;
      if (added && "id" in added && added.id) ids[title] = added.id;
    }
    return ids;
  });
}

test("words start in Best Match; Newest First is one click away and the window's order stays", async ({
  page,
}) => {
  await open(page);
  const before = await stored(page);
  await openView(page);
  await expect(orders(page)).toHaveText(["Newest First", "Oldest First", "By Color"]);
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveAttribute("aria-expanded", "false");

  await input(page).fill("carq");
  await expect.poll(() => shown(page)).toEqual(["Carq", "Carqds", "Carqved"]);
  await openView(page);
  await expect(orders(page)).toHaveText(["Best Match", "Newest First", "Oldest First", "By Color"]);
  await expect(order(page, "Best Match")).toHaveAttribute("aria-checked", "true");
  await order(page, "Newest First").click();
  await expect.poll(() => shown(page)).toEqual(["Carqds", "Carqved", "Carq"]);

  // It holds while there are words, also other ones.
  await input(page).fill("carqd");
  await expect.poll(() => shown(page)).toEqual(["Carqds"]);
  await openView(page);
  await expect(order(page, "Newest First")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveAttribute("aria-expanded", "false");

  // Without words the library is in its own order again, and the next search starts anew.
  await input(page).fill("");
  await expect.poll(async () => (await shown(page)).length).toBeGreaterThan(3);
  expect(await stored(page)).toBe(before);
  await input(page).fill("carq");
  await expect.poll(() => shown(page)).toEqual(["Carq", "Carqds", "Carqved"]);
});

test("a rename under an open search moves the item to where it now belongs", async ({ page }) => {
  const ids = await open(page);
  await input(page).fill("carq");
  await expect.poll(() => shown(page)).toEqual(["Carq", "Carqds", "Carqved"]);
  await page.evaluate(
    (id) =>
      window.__colorMock?.client.call("items.update", { id: id as never, title: "A carq, red" }),
    ids.Carqved,
  );
  await expect.poll(() => shown(page)).toEqual(["A carq, red", "Carq", "Carqds"]);
});

test("with a Color chip too, Closest Color rules and Best Match stands after it", async ({
  page,
}) => {
  await openStory(page, "app-color--chip");
  await expect(page.locator(".sq-search .sq-shell-search-chip")).toHaveCount(1);
  await input(page).fill("a");
  await openView(page);
  await expect(orders(page)).toHaveText([
    "Closest Color",
    "Best Match",
    "Newest First",
    "Oldest First",
    "By Color",
  ]);
  await expect(order(page, "Closest Color")).toHaveAttribute("aria-checked", "true");
  await order(page, "Best Match").click();
  await openView(page);
  await expect(order(page, "Best Match")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveAttribute("aria-expanded", "false");

  // It goes with the words: the color's pictures are there, the closest first.
  await input(page).fill("");
  await expect.poll(async () => (await shown(page)).length).toBeGreaterThan(0);
  await openView(page);
  await expect(orders(page)).toHaveText([
    "Closest Color",
    "Newest First",
    "Oldest First",
    "By Color",
  ]);
  await expect(order(page, "Closest Color")).toHaveAttribute("aria-checked", "true");
});
