import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// What a person who does not see the window hears of what they did: the words of the one region
// that announces, in the order they came.

const region = "[data-announcer]";
const search = (page: Page) => page.getByRole("searchbox").first();

/** Keeps every sentence the region is given from here on, and every status that comes and goes. */
async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate((sel) => {
    const heard: string[] = [];
    Object.assign(window, { __heard: heard });
    const say = (el: Element) => {
      const words = el.textContent?.trim();
      if (words) heard.push(words);
    };
    const at = document.querySelector(sel);
    if (at) new MutationObserver(() => say(at)).observe(at, { childList: true });
    new MutationObserver((all) => {
      for (const node of all.flatMap((m) => [...m.addedNodes]))
        if (node instanceof Element)
          for (const el of [node, ...node.querySelectorAll("*")])
            if (el.matches("[role='status'], [role='alert']")) say(el);
    }).observe(document.body, { childList: true, subtree: true });
  }, region);
  return () => page.evaluate(() => (window as unknown as { __heard: string[] }).__heard);
}

test("a search says how many it found, or that there is nothing, and never that it loads", async ({
  page,
}) => {
  await openStory(page, "app-shell--playground");
  const heard = await listen(page);
  await search(page).focus();
  await page.keyboard.type("ember", { delay: 30 });
  await expect(page.locator(region)).toHaveText(/^\d+ items?$/);
  const total = await page.locator(".sq-grid [aria-setsize]").first().getAttribute("aria-setsize");
  await expect(page.locator(region)).toHaveText(`${total} items`);
  await search(page).fill("zzqx");
  await expect(page.locator(region)).toHaveText("No results for “zzqx”");
  await search(page).fill("");
  await expect(page.locator(region)).toHaveText(/^[\d,]+ items$/);
  const all = await heard();
  expect(all).toHaveLength(3);
  expect(all.join(" ")).not.toContain("Loading");
});

test("an app that was allowed is said to be connected", async ({ page }) => {
  await page.clock.install();
  await openStory(page, "app-pairing--request");
  const panel = page.getByRole("alertdialog", { name: /wants to connect$/ });
  await expect(panel).toBeVisible();
  await page.clock.fastForward(600);
  await panel.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator(region)).toHaveText("Claude Desktop is connected");
});

test("the things of a board just made have their items' names", async ({ page }) => {
  await openStory(page, "app-boards--selected");
  await page.getByRole("button", { name: "Add to Board" }).click();
  await page.getByRole("menuitem", { name: "New Board" }).click();
  const things = page.locator(".sq-board-host [data-node-id]");
  await expect(things.first()).toBeVisible();
  await expect
    .poll(() =>
      things.evaluateAll((all) => all.filter((el) => el.ariaLabel?.startsWith("Untitled")).length),
    )
    .toBe(0);
  // Each is called what its item is called in the library.
  const same = await page.evaluate(async () => {
    const boards = (window as unknown as { __boards: { client: { call: CallableFunction } } })
      .__boards;
    const { rows } = await boards.client.call("items.query", {});
    const { items } = await boards.client.call("items.get", {
      ids: rows.slice(0, 5).map((r: [string]) => r[0]),
    });
    const names = [...document.querySelectorAll(".sq-board-host [data-node-id]")].map(
      (el) => el.ariaLabel ?? "",
    );
    return items.filter(
      (i: { title?: string }) => i.title && !names.some((n) => n.includes(i.title ?? "")),
    ).length;
  });
  expect(same).toBe(0);
});
