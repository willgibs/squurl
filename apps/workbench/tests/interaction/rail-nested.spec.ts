import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A collection inside another starts one step (25 px) in from its parent's row in the rail, with
// its row's fill, in a wide window and in the narrowest it stands in; a long name still ends in "…".

const LONG = "A collection inside another with a name far too long for the rail to show whole";

/** Sends one command to the story's mock core, as any client would. */
const call = (page: Page, command: string, params: object) =>
  page.evaluate(
    async ([c, p]) => {
      const lib = window.__footMock?.library;
      if (!lib) throw new Error("no story library");
      const reply = (await lib.connect().handle({ v: 1, id: c, command: c, params: p })) as {
        result?: { collections?: { id: string; name: string }[] };
      };
      return reply.result?.collections ?? [];
    },
    [command, params] as const,
  );

/** Each collection row's left edge and depth, top to bottom. */
const rows = (page: Page) =>
  page
    .locator(".sq-shell-rail-list nav[aria-label='Collections'] .sq-rail-row")
    .evaluateAll((els) =>
      els.map((e) => ({
        left: e.getBoundingClientRect().left,
        picture: e.querySelector(".sq-picture-mark")?.getBoundingClientRect().left ?? -1,
        name: e.querySelector(".sq-rail-label")?.getBoundingClientRect().left ?? -1,
        depth: e.getAttribute("data-depth"),
        text: e.textContent ?? "",
      })),
    );

for (const size of [
  { width: 1280, height: 800 },
  { width: 900, height: 500 },
]) {
  test(`at ${size.width} x ${size.height}, a nested row starts one step in from its parent's`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openStory(page, "app-rail-foot--none");
    await expect(page.locator(".sq-rail-row[data-depth='1']").first()).toBeAttached();
    const all = await rows(page);
    const i = all.findIndex((r) => r.depth === "1");
    expect(i).toBeGreaterThan(0);
    const child = all[i];
    const parent = all
      .slice(0, i)
      .reverse()
      .find((r) => r.depth === null);
    if (!child || !parent) throw new Error("no parent and child rows");
    expect(child.left - parent.left).toBe(25);
    // The child's picture sits under the parent's name.
    expect(child.picture).toBe(parent.name);
    // Top-level rows share one left edge.
    for (const r of all.filter((x) => x.depth === null)) expect(r.left).toBe(parent.left);
  });
}

test("a long name in a nested row ends in “…”, and the current row's fill starts at the indent", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 500 });
  await openStory(page, "app-rail-foot--none");
  const list = await call(page, "collections.list", {});
  const first = list[0];
  if (!first) throw new Error("no collection");
  await call(page, "collections.create", { name: LONG, parentId: first.id });
  const row = page.locator(".sq-rail-row[data-depth='1']", { hasText: LONG });
  await expect(row).toBeAttached();
  const label = row.locator(".sq-rail-label");
  expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await label.evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
  const box = await row.boundingBox();
  const nav = await page.locator(".sq-shell-rail-list nav[aria-label='Collections']").boundingBox();
  if (!box || !nav) throw new Error("no boxes");
  // The row ends where every row ends: only its left edge moved.
  expect(Math.round(box.x + box.width)).toBe(Math.round(nav.x + nav.width));
  await row.scrollIntoViewIfNeeded();
  await row.click();
  await expect(row).toHaveAttribute("aria-current", "page");
  // The fill eases in: wait for it, then read where it starts.
  await expect
    .poll(() => row.evaluate((el) => getComputedStyle(el).backgroundColor))
    .not.toBe("rgba(0, 0, 0, 0)");
  const fill = await row.evaluate((el) => ({ left: el.getBoundingClientRect().left }));
  expect(fill.left).toBe(box.x);
});
