import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Dragging saves onto the rail (board R11-5, A and A) with the real mouse, in WebKit and
// Chromium: onto a collection, onto the Trash, Escape, a drop on All, one command per drop, a card
// beside the selection, Hidden from Hidden, no drag in the Trash, and the list scrolling at its edge.

// Every step waits on a condition; these limits only bound a hang on a loaded machine.
test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ viewport: { width: 1280, height: 800 } });

const PLAYGROUND = "app-dragging--playground";

const card = (page: Page, idx: number) =>
  page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);
const rail = (page: Page) => page.getByRole("navigation", { name: "Library views" });
const row = (page: Page, name: string) => rail(page).getByRole("link", { name, exact: true });
const label = (page: Page) => page.locator(".sq-drag-label");
// What travels: its root has no box of its own, so visibility is read from its pictures.
const stack = (page: Page) => page.locator(".sq-drag-picture");

/** How many times the page sent a command. */
const sent = (page: Page, command: string) =>
  page.evaluate((c) => window.__dragMock?.calls.filter((x) => x === c).length ?? -1, command);

const idsAt = (page: Page, idxs: number[]) =>
  page.evaluate((list) => {
    const ctl = window.__squurlShell?.grid?.controller;
    return list.map((i) => String(ctl?.rows.idAt(i)));
  }, idxs);

async function collectionId(page: Page, name: string): Promise<string> {
  return page.evaluate(async (n) => {
    const list = (await window.__dragMock?.client.call("collections.list"))?.collections ?? [];
    return String(list.find((c) => c.name === n)?.id);
  }, name);
}

/** How many of the items are in the collection, read from the core. */
const inCollection = (page: Page, id: string, items: string[]) =>
  page.evaluate(
    async ({ id, items }) => {
      const got = await window.__dragMock?.client.call("items.get", { ids: items as never });
      return (got?.items ?? []).filter((it) => (it.collectionIds as string[]).includes(id)).length;
    },
    { id, items },
  );

const trashCount = (page: Page) =>
  page.evaluate(async () => (await window.__dragMock?.client.call("library.info"))?.trashCount);

const selectedCount = (page: Page) =>
  page.locator(".sq-shell-grid [role='option'][aria-selected='true']").count();

async function select(page: Page, idxs: number[]): Promise<void> {
  for (const [n, i] of idxs.entries()) {
    await card(page, i).click(n === 0 ? {} : { modifiers: ["ControlOrMeta"] });
  }
  await expect.poll(() => selectedCount(page)).toBe(idxs.length);
}

/** Presses a card and moves past the 4 px threshold, holding the button. */
async function lift(page: Page, idx: number): Promise<void> {
  const b = await card(page, idx).boundingBox();
  if (!b) throw new Error("no card");
  await page.mouse.move(b.x + b.width * 0.45, b.y + b.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.45 + 12, b.y + b.height * 0.4 + 8, { steps: 3 });
  await expect(stack(page).last()).toBeVisible();
}

/** Opens a view from the rail and waits until its grid has loaded. */
async function openView(page: Page, name: string): Promise<void> {
  await row(page, name).click();
  await expect(row(page, name)).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".sq-shell[data-settling]")).toHaveCount(0);
}

async function over(page: Page, target: Locator, fx = 0.5): Promise<void> {
  const b = await target.boundingBox();
  if (!b) throw new Error("no target");
  await page.mouse.move(b.x + b.width * fx, b.y + b.height / 2, { steps: 10 });
}

test.beforeEach(async ({ page }) => {
  await openStory(page, PLAYGROUND);
});

test("three dragged onto a collection go in, the toast counts the new ones, Undo takes them out", async ({
  page,
}) => {
  const ids = await idsAt(page, [0, 1, 2]);
  const interiors = await collectionId(page, "Interiors");
  // Of the three, exactly one is in Interiors already (the sample library puts some there).
  await page.evaluate(
    async ({ id, items }) => {
      const c = window.__dragMock?.client;
      await c?.call("collections.removeItems", { id: id as never, itemIds: items as never });
      await c?.call("collections.addItems", { id: id as never, itemIds: [items[0]] as never });
    },
    { id: interiors, items: ids },
  );
  await select(page, [0, 1, 2]);
  const calls = await sent(page, "collections.addItems");
  await lift(page, 1);
  await expect(page.locator(".sq-drag-picture")).toHaveCount(3);
  await expect(page.locator(".sq-drag-count")).toHaveText("3");
  await expect(page.locator(".sq-shell-grid [data-held]")).toHaveCount(3);
  await over(page, row(page, "Interiors"));
  await expect(row(page, "Interiors")).toHaveAttribute("data-drop-target", "");
  await expect(label(page)).toHaveText("Add 3 items to Interiors");
  // Cards are not files: the import overlay never shows, and nothing is sent before the drop.
  await expect(page.locator(".sq-shell-drop")).toHaveCount(0);
  expect(await sent(page, "collections.addItems")).toBe(calls);
  await page.mouse.up();
  const toast = page.locator(".sq-toast", { hasText: "Added 2 items to Interiors" });
  await expect(toast).toBeVisible();
  // The drop is the action only: the release on the row does not open the collection.
  await expect(row(page, "All")).toHaveAttribute("aria-current", "page");
  await expect(stack(page)).toHaveCount(0);
  await expect(row(page, "Interiors")).not.toHaveAttribute("data-drop-target", "");
  await expect(page.locator(".sq-shell-grid [data-held]")).toHaveCount(0);
  await expect.poll(() => inCollection(page, interiors, ids)).toBe(3);
  expect(await selectedCount(page)).toBe(3);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => inCollection(page, interiors, ids)).toBe(1);
});

test("three dragged onto the Trash are in the Trash, and Undo brings them back", async ({
  page,
}) => {
  const before = await trashCount(page);
  await select(page, [0, 1, 2]);
  await lift(page, 2);
  await over(page, row(page, "Trash"));
  await expect(row(page, "Trash")).toHaveAttribute("data-drop-target", "");
  await expect(label(page)).toHaveText("Move 3 items to Trash");
  expect(await sent(page, "items.trash")).toBe(0);
  await page.mouse.up();
  const toast = page.locator(".sq-toast", { hasText: "Moved 3 items to Trash" });
  await expect(toast).toBeVisible();
  await expect.poll(() => trashCount(page)).toBe((before ?? 0) + 3);
  expect(await sent(page, "items.trash")).toBe(1);
  // The view stays, and keyboard focus moves to the card now in the pressed one's place.
  await expect(row(page, "All")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".sq-shell-grid [role='option'][data-idx='2']")).toBeFocused();
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => trashCount(page)).toBe(before);
});

test("Escape ends a drag and nothing is sent; the selection stays", async ({ page }) => {
  await select(page, [0, 1]);
  await lift(page, 0);
  await over(page, row(page, "Interiors"));
  await expect(label(page)).toHaveText("Add 2 items to Interiors");
  await page.keyboard.press("Escape");
  await expect(stack(page)).toHaveCount(0);
  await expect(row(page, "Interiors")).not.toHaveAttribute("data-drop-target", "");
  await expect(page.locator(".sq-shell-grid [data-held]")).toHaveCount(0);
  await page.mouse.up();
  expect(await sent(page, "collections.addItems")).toBe(0);
  expect(await selectedCount(page)).toBe(2);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("a drop on All, or anywhere but a target, does nothing", async ({ page }) => {
  await select(page, [0, 1]);
  await lift(page, 1);
  // The Inbox takes nothing either.
  await over(page, rail(page).getByRole("link", { name: /^Inbox/ }));
  await expect(label(page)).toHaveCount(0);
  await expect(rail(page).locator("[data-drop-target]")).toHaveCount(0);
  await over(page, row(page, "All"));
  await expect(stack(page).last()).toBeVisible();
  await expect(label(page)).toHaveCount(0);
  await expect(rail(page).locator("[data-drop-target]")).toHaveCount(0);
  await page.mouse.up();
  await expect(stack(page)).toHaveCount(0);
  await lift(page, 1);
  await over(page, card(page, 5));
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  const writes = await page.evaluate(
    () => window.__dragMock?.calls.filter((c) => /addItems|trash|hide/.test(c)).length,
  );
  expect(writes).toBe(0);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
  expect(await selectedCount(page)).toBe(2);
});

test("one drop sends one command, however the release repeats", async ({ page }) => {
  await select(page, [0, 1]);
  await lift(page, 0);
  await over(page, row(page, "Interiors"));
  await expect(row(page, "Interiors")).toHaveAttribute("data-drop-target", "");
  await page.mouse.up();
  // A second release and a lost pointer after the drop find no drag.
  await page.evaluate(() => {
    for (const type of ["pointerup", "pointercancel"]) {
      window.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true }));
    }
  });
  // Nor does a click at once on the same row.
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator(".sq-toast", { hasText: "Added 2 items to Interiors" })).toBeVisible();
  expect(await sent(page, "collections.addItems")).toBe(1);
});

test("a card beside the selection travels alone and the selection stays", async ({ page }) => {
  const [moved] = await idsAt(page, [3]);
  const interiors = await collectionId(page, "Interiors");
  await select(page, [0, 1]);
  await lift(page, 3);
  await expect(page.locator(".sq-drag-picture")).toHaveCount(1);
  await expect(page.locator(".sq-drag-count")).toHaveCount(0);
  await expect(page.locator(".sq-shell-grid [data-held]")).toHaveCount(1);
  await expect(card(page, 3)).toHaveAttribute("data-held", "");
  await over(page, row(page, "Interiors"));
  await expect(label(page)).toHaveText("Add 1 item to Interiors");
  await page.mouse.up();
  await expect(page.locator(".sq-toast", { hasText: "Added 1 item to Interiors" })).toBeVisible();
  await expect.poll(() => inCollection(page, interiors, [moved as string])).toBe(1);
  expect(await selectedCount(page)).toBe(2);
  await expect(card(page, 3)).toHaveAttribute("aria-selected", "false");
});

test("from Hidden, Hidden takes nothing; in the Trash nothing can be dragged", async ({ page }) => {
  // One item hidden, then the Hidden view.
  const [hid] = await idsAt(page, [0]);
  await select(page, [0]);
  await lift(page, 0);
  await over(page, row(page, "Hidden"));
  await expect(label(page)).toHaveText("Hide 1 item");
  await page.mouse.up();
  await expect(page.locator(".sq-toast", { hasText: "Hid 1 item" })).toBeVisible();
  await openView(page, "Hidden");
  await expect.poll(async () => (await idsAt(page, [0]))[0]).toBe(hid);
  await expect(card(page, 0)).toBeVisible();
  await lift(page, 0);
  await over(page, row(page, "Hidden"));
  await expect(label(page)).toHaveCount(0);
  await expect(row(page, "Hidden")).not.toHaveAttribute("data-drop-target", "");
  await page.mouse.up();
  expect(await sent(page, "items.hide")).toBe(1);
  // The Trash: a press and a move carry nothing.
  await openView(page, "Trash");
  await page.evaluate(async () => {
    const c = window.__dragMock?.client;
    const rows = (await c?.call("items.query", { filter: {}, limit: 1 }))?.rows ?? [];
    await c?.call("items.trash", { ids: rows.map((r) => r[0]) });
  });
  await expect(card(page, 0)).toBeVisible();
  const b = await card(page, 0).boundingBox();
  if (!b) throw new Error("no card");
  await page.mouse.move(b.x + 20, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 50, { steps: 4 });
  await expect(stack(page)).toHaveCount(0);
  await page.mouse.up();
});

test("the rail's list scrolls while the pointer rests at its edge; the foot stays", async ({
  page,
}) => {
  await openStory(page, "app-dragging--many-collections");
  const list = page.locator(".sq-shell-rail-list");
  await expect
    .poll(() => list.evaluate((el) => el.scrollHeight > el.clientHeight + 100))
    .toBe(true);
  const foot = await row(page, "Trash").boundingBox();
  await lift(page, 0);
  const box = await list.boundingBox();
  if (!box) throw new Error("no list");
  // Within 24 px of the list's bottom edge, then still.
  await page.mouse.move(box.x + 60, box.y + box.height - 8, { steps: 10 });
  await expect
    .poll(() => list.evaluate((el) => el.scrollTop), { timeout: 20_000 })
    .toBeGreaterThan(40);
  // Out of the band it stops.
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 });
  // Ten frames later it has not moved.
  const still = await list.evaluate(async (el) => {
    const top = el.scrollTop;
    for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));
    return el.scrollTop - top;
  });
  expect(still).toBe(0);
  expect(await row(page, "Trash").boundingBox()).toEqual(foot);
  // The rows stand 2 px apart, so the pointer goes to the center of the row nearest the middle.
  const center = await list.evaluate((el) => {
    const mid = el.getBoundingClientRect().top + el.clientHeight / 2;
    const rows = [...el.querySelectorAll("[data-drop]")].map((r) => r.getBoundingClientRect());
    const near = rows.sort(
      (a, b) => Math.abs(a.y + a.height / 2 - mid) - Math.abs(b.y + b.height / 2 - mid),
    )[0];
    return near ? { x: near.x + near.width / 2, y: near.y + near.height / 2 } : null;
  });
  if (!center) throw new Error("no row");
  await page.mouse.move(center.x, center.y, { steps: 2 });
  // The row now under the pointer is the target.
  await expect(rail(page).locator("[data-drop-target]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await sent(page, "collections.addItems")).toBe(0);
});

test("the stack fans out as it appears; with reduced motion it appears at once", async ({
  page,
}) => {
  const fans = () =>
    stack(page).evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName));
  await select(page, [0, 1, 2]);
  await lift(page, 1);
  expect(await fans()).toEqual(["sq-drag-fan", "sq-drag-fan", "sq-drag-fan"]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await lift(page, 1);
  expect(await fans()).toEqual(["none", "none", "none"]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("a point between two rail rows belongs to the nearer row, held or clicked", async ({
  page,
  browserName,
}) => {
  const upper = row(page, "Interiors");
  const lower = row(page, "Posters");
  const a = await upper.boundingBox();
  const b = await lower.boundingBox();
  if (!a || !b) throw new Error("no rows");
  // The rows are 30 px tall at a 32 px pitch: the gap between them is 2 px, painted by neither.
  expect(a.height).toBe(30);
  const gap = a.y + a.height;
  expect(b.y - gap).toBe(2);
  const mid = gap + 1;
  const x = a.x + a.width / 2;
  // The gap's two pixel rows. WebKit (the Mac app's engine) reports the pointer at whole pixels,
  // so there 0.5 px above and below the middle are the same two rows; Chromium hit-tests a
  // fractional point at the next whole pixel, so it is tested at the whole pixels only.
  const points =
    browserName === "webkit"
      ? [
          [gap, "Interiors"],
          [mid - 0.5, "Interiors"],
          [mid, "Posters"],
          [mid + 0.5, "Posters"],
        ]
      : [
          [gap, "Interiors"],
          [mid, "Posters"],
        ];
  /** The names of the rows that carry `data-drop-target`. */
  const lit = () =>
    rail(page)
      .locator("[data-drop-target] .sq-rail-label")
      .evaluateAll((els) => els.map((el) => el.textContent));
  const ids = await idsAt(page, [0]);
  const interiors = await collectionId(page, "Interiors");
  await page.evaluate(
    async ({ id, items }) =>
      window.__dragMock?.client.call("collections.removeItems", {
        id: id as never,
        itemIds: items as never,
      }),
    { id: interiors, items: ids },
  );
  await select(page, [0]);
  await lift(page, 0);
  await page.mouse.move(x, mid, { steps: 10 });
  // At the exact middle either neighbor is the nearer one.
  await expect.poll(lit).toHaveLength(1);
  expect(["Interiors", "Posters"]).toContain((await lit())[0]);
  for (const [y, name] of [...points].reverse()) {
    await page.mouse.move(x, y as number);
    await expect.poll(lit).toEqual([name]);
  }
  await expect(label(page)).toHaveText("Add 1 item to Interiors");
  await page.mouse.up();
  await expect.poll(() => inCollection(page, interiors, ids)).toBe(1);
  await expect(stack(page)).toHaveCount(0);
  // Without a drag, a click in the gap opens the nearer row.
  for (const [y, name] of points) {
    await row(page, "All").click();
    await expect(row(page, "All")).toHaveAttribute("aria-current", "page");
    await page.mouse.click(x, y as number);
    await expect(name === "Interiors" ? upper : lower).toHaveAttribute("aria-current", "page");
  }
});

test("a press that moves 4 px or less is a click; past 4 px it is a drag", async ({ page }) => {
  const b = await card(page, 3).boundingBox();
  if (!b) throw new Error("no card");
  const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 3, at.y + 2);
  await page.mouse.up();
  // A click selects the card; a drag would not have.
  await expect(card(page, 3)).toHaveAttribute("aria-selected", "true");
  expect(await selectedCount(page)).toBe(1);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 4, at.y + 2);
  await expect(stack(page).last()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await selectedCount(page)).toBe(1);
});
