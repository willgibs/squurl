import { expect, type Page, test } from "@playwright/test";
import type { ItemFilter, ItemID } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

// More like this on the mock core: the card's menu and the Inspector ask,
// the grid shows the nearest pictures under a "Like" chip, and every other chip narrows them.

const input = (page: Page) => page.locator(".sq-shell-search .sq-search-input");
const likeChip = (page: Page) => page.locator(".sq-search .sq-shell-search-chip-thumb");
const endLine = (page: Page) => page.locator(".sq-shell-like-end");
const shown = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    if (!ctl) return [] as string[];
    return Array.from({ length: ctl.rows.count }, (_, i) => String(ctl.rows.idAt(i)));
  });
/** The story's picture and what the core finds nearest to it: the window's rows must equal it. */
const nearest = (page: Page, limit: number, filter: ItemFilter = {}) =>
  page.evaluate(
    async ([limit, filter]) => {
      const m = window.__likeMock;
      if (!m) return [] as string[];
      const r = await m.client.call("items.similar", { id: m.source, limit, filter });
      return [String(m.source), ...r.rows.map((row) => String(row[0]))];
    },
    [limit, filter] as const,
  );

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-more-like-this--${story}`);
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}

test("More like this in the card's menu gives the chip, and the nearest pictures after the picture itself", async ({
  page,
}) => {
  await openStory(page, "app-collections--item-menu-picture");
  const row = page.getByRole("menu").getByRole("menuitem", { name: "More Like This" });
  await expect(row).toBeVisible();
  const id = await page.evaluate(() => {
    const card = document.querySelector<HTMLElement>(
      ".sq-grid [role='option'][aria-selected='true']",
    );
    const ctl = window.__squurlShell?.grid?.controller;
    return ctl && card ? String(ctl.rows.idAt(Number(card.dataset.idx))) : "";
  });
  await row.click();
  await expect(likeChip(page)).toBeVisible();
  const want = await page.evaluate(async (id) => {
    const c = window.__collectionsMock?.client;
    const r = await c?.call("items.similar", {
      id: id as ItemID,
      limit: 50,
      filter: { kinds: ["image"] },
    });
    return (r?.rows ?? []).map((x) => String(x[0]));
  }, id);
  expect(want.length).toBeGreaterThan(0);
  await expect.poll(() => shown(page)).toEqual([id, ...want]);
});

test("a tag chip narrows the pictures compared; × leaves and the window's order returns", async ({
  page,
}) => {
  await open(page, "like-chip");
  const all = await nearest(page, 50);
  await expect.poll(() => shown(page)).toEqual(all);
  const some = all.filter((_, i) => i % 3 === 0);
  await page.evaluate(async (ids) => {
    await window.__likeMock?.client.call("tags.add", {
      itemIds: ids as ItemID[],
      name: "thirds",
    });
  }, some);
  await input(page).fill("tag:third");
  await page
    .locator(".sq-shell-suggest")
    .getByRole("option", { name: /thirds/ })
    .waitFor();
  await input(page).press("Enter");
  await expect(page.getByRole("button", { name: "Tag: thirds. Remove" })).toBeVisible();
  await expect.poll(() => shown(page)).toEqual(some);

  await page.getByRole("button", { name: /^Like .*\. Remove$/ }).click();
  await expect(likeChip(page)).toHaveCount(0);
  const tagged = await page.evaluate(async () => {
    const m = window.__likeMock;
    const tags = (await m?.client.call("tags.list", {}))?.tags ?? [];
    const t = tags.find((x) => x.name === "thirds");
    const r = await m?.client.call("items.query", {
      filter: { tagIds: [t?.id as never] },
      sort: "newest",
    });
    return (r?.rows ?? []).map((x) => String(x[0]));
  });
  await expect.poll(() => shown(page)).toEqual(tagged);
});

test("Show 50 more asks again with 100, in place", async ({ page }) => {
  await open(page, "end-line");
  await expect(endLine(page)).toContainText("These are the 50 pictures that look most like it.");
  await endLine(page).getByRole("button", { name: "Show 50 More" }).click();
  await expect(endLine(page)).toContainText("These are the 100 pictures that look most like it.");
  await expect.poll(() => shown(page)).toEqual(await nearest(page, 100));
});

test("Most alike leads the Order; another order re-sorts the same set, not the stored one", async ({
  page,
}) => {
  await open(page, "like-chip");
  const alike = await nearest(page, 50);
  const view = page.getByRole("button", { name: "View" });
  const stored = () =>
    page.evaluate(() => window.__storyPreferencesKept?.initial["library.order"] ?? null);
  const before = await stored();
  await view.click();
  const menu = page.locator(".sq-shell-view-menu");
  await expect(menu.getByRole("menuitemradio", { name: "Most Alike" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(menu.getByRole("group", { name: "Order" }).getByRole("menuitemradio")).toHaveText([
    "Most Alike",
    "Newest First",
    "Oldest First",
  ]);
  await menu.getByRole("menuitemradio", { name: "Oldest First" }).click();
  await expect.poll(async () => (await shown(page)).join()).not.toEqual(alike.join());
  expect([...(await shown(page))].sort()).toEqual([...alike].sort());
  expect(await stored()).toBe(before);

  await page.getByRole("button", { name: /^Like .*\. Remove$/ }).click();
  await expect(likeChip(page)).toHaveCount(0);
  await view.click();
  await expect(menu.getByRole("menuitemradio", { name: "Most Alike" })).toHaveCount(0);
  await expect(menu.getByRole("menuitemradio", { name: "Newest First" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

test("the Inspector's nearest stand whole in one line and open in the view; its heading gives the chip", async ({
  page,
}) => {
  await open(page, "inspector-similar");
  const section = page.locator(".sq-shell-similar");
  const near = section.locator(".sq-inspector-near");
  await expect(near.first()).toBeVisible();
  // One height, and together the label's width.
  const boxes = await near.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { h: r.height, right: r.right, left: r.left };
    }),
  );
  expect(new Set(boxes.map((b) => b.h)).size).toBe(1);
  expect((boxes.at(-1)?.right ?? 0) - (boxes[0]?.left ?? 0)).toBe(264);
  const name = (await near.nth(1).getAttribute("aria-label")) ?? "";
  await near.nth(1).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(name);

  await section.getByRole("button", { name: "More Like This" }).click();
  await expect(page.locator(".sq-shell-inspector")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Like ${name}. Remove` })).toBeVisible();
});

test("the picture the chip stands for goes to the Trash: the chip goes", async ({ page }) => {
  await open(page, "like-chip");
  await expect(likeChip(page)).toBeVisible();
  await page.evaluate(async () => {
    const m = window.__likeMock;
    await m?.client.call("items.trash", { ids: [m.source] });
  });
  await expect(likeChip(page)).toHaveCount(0);
});

test("while pictures are read the end line says so; what was read then waits above the view, and is there at its top", async ({
  page,
}) => {
  await open(page, "pending");
  await expect(endLine(page)).toContainText("More may appear.");
  // The story stands at the end of the rows, where nothing that comes by itself moves them.
  const before = await shown(page);
  await page.evaluate(() => window.__likeMock?.library.finishAnalysis());
  // The picture asked about is not one of those that look like it.
  await expect(endLine(page)).toContainText(`These are the ${before.length + 1} pictures`);
  await expect
    .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller.waiting))
    .toBe(2);
  expect(await shown(page)).toEqual(before);
  await page.evaluate(() => window.__squurlShell?.grid?.controller.scroller?.scrollTo({ top: 0 }));
  await expect.poll(() => shown(page)).toEqual(await nearest(page, 50));
  expect(await shown(page)).toHaveLength(before.length + 2);
});

test("a picture not yet read gives the pending line alone, no No results; its rows come after analysis.ready", async ({
  page,
}) => {
  await open(page, "pending-no-rows");
  await expect(likeChip(page)).toBeVisible();
  await expect(endLine(page)).toContainText("More may appear.");
  await expect(endLine(page).getByRole("button")).toHaveCount(0);
  // The grid area holds no "No results" state and its "Clear Search" (the capsule's own clear stays).
  const area = page.locator(".sq-shell-grid-area");
  await expect(area.getByText("No results")).toHaveCount(0);
  await expect(area.getByRole("button", { name: "Clear Search" })).toHaveCount(0);
  expect(await shown(page)).toEqual([]);
  await page.evaluate(() => window.__likeMock?.library.finishAnalysis());
  await expect.poll(async () => (await shown(page)).length).toBeGreaterThan(0);
  await expect(endLine(page)).not.toContainText("More may appear.");
});

test("More like this inside a collection: the chip beside In Interiors, the call filtered by it", async ({
  page,
}) => {
  await openStory(page, "app-collections--opened");
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  // The first card that is a picture (More like this is offered for pictures).
  let idx = "";
  await expect
    .poll(async () => {
      idx = await page.evaluate(() => {
        const ctl = window.__squurlShell?.grid?.controller;
        for (const c of document.querySelectorAll<HTMLElement>(".sq-grid [role='option']")) {
          if (ctl?.record(Number(c.dataset.idx))?.kind === "image") return c.dataset.idx ?? "";
        }
        return "";
      });
      return idx;
    })
    .not.toBe("");
  const card = page.locator(`.sq-grid [role='option'][data-idx='${idx}']`);
  await card.click();
  await card.click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "More Like This" }).click();
  await expect(likeChip(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "In Interiors. Remove" })).toBeVisible();
  const interiors = await page.evaluate(async () => {
    const r = await window.__collectionsMock?.client.call("collections.list");
    return r?.collections.find((c) => c.name === "Interiors")?.id ?? null;
  });
  expect(interiors).not.toBeNull();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window.__collectionsMock?.lastArgs("items.similar") as { filter?: ItemFilter })?.filter
            ?.collectionIds ?? null,
      ),
    )
    .toEqual([interiors]);
});

test("a hostile title is shown in the chip as cleaned text, never markup", async ({ page }) => {
  await open(page, "like-chip");
  const title = "Poster\u0000\u202Egnp.exe\u200B <img src=x onerror=alert(1)>";
  await page.evaluate(async (title) => {
    const m = window.__likeMock;
    await m?.client.call("items.update", { id: m.source, title });
  }, title);
  const chip = page.getByRole("button", { name: /^Like Poster.*\. Remove$/ });
  await expect(chip).toBeVisible();
  const name = (await chip.getAttribute("aria-label")) ?? "";
  const hidden = (t: string) => ["\u0000", "\u202E", "\u200B"].some((c) => t.includes(c));
  expect(hidden(name)).toBe(false);
  const text = (await page.locator(".sq-search").textContent()) ?? "";
  expect(text).toContain("<img src=x onerror=alert(1)>");
  expect(hidden(text)).toBe(false);
  await expect(page.locator(".sq-search img[src='x']")).toHaveCount(0);
});

test("Show 50 more asks once under a held Return", async ({ page }) => {
  await open(page, "end-line");
  const more = endLine(page).getByRole("button", { name: "Show 50 More" });
  await more.focus();
  // A held key repeats its keydown; the button refuses each repeat, so only the first press acts.
  await page.evaluate(() => {
    const w = window as unknown as { __repeats: boolean[] };
    w.__repeats = [];
    document.addEventListener("keydown", (e) => {
      if (e.repeat) w.__repeats.push(e.defaultPrevented);
    });
  });
  await page.keyboard.down("Enter");
  await expect(endLine(page)).toContainText("These are the 100 pictures that look most like it.");
  await more.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  const repeats = await page.evaluate(
    () => (window as unknown as { __repeats: boolean[] }).__repeats,
  );
  expect(repeats).toEqual([true, true]);
  await expect(endLine(page)).toContainText("These are the 100 pictures that look most like it.");
});
