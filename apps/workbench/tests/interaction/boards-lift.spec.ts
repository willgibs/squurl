import { expect, type Page, test } from "@playwright/test";
import type { BoardNode } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

// A thing lifted out of its picture. The story's pictures hold two discs each, a quarter and three
// quarters across; the second picture lies over the right half of the first.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const surface = (page: Page) => board(page).locator(".sq-board-host").getByRole("listbox");
const button = (page: Page, name: string) =>
  board(page).locator(".sq-board-bar").getByRole("button", { name, exact: true });
const id = (n: number) => `nod_${String(n).padStart(26, "0")}`;
const selected = (page: Page) => board(page).getByRole("option", { selected: true });

const picture = (page: Page, n: number): Promise<BoardNode | undefined> =>
  page.evaluate(async (of) => {
    const m = window.__boards;
    const open = m && (await m.client.call("boards.list", {})).boards.find((b) => b.name === "A");
    if (!open) throw new Error("no board A");
    return (await m.client.call("boards.get", { id: open.id })).nodes.find((x) => x.id === of);
  }, id(n));

test("one of two things is lifted out, stands alone, and goes back whole", async ({ page }) => {
  await openStory(page, "app-boards--open-lift");
  await expect(surface(page)).toBeFocused();
  await expect(surface(page)).not.toHaveAttribute("data-moving");
  const before = await picture(page, 2);
  const box = await board(page)
    .locator(`[data-node-id="${id(2)}"]`)
    .boundingBox();
  if (!before || !box) throw new Error("not on screen");
  /** A press at a share of where the second picture lies now, whatever is lifted out of it. */
  const press = (x: number, y: number) =>
    page.mouse.click(box.x + x * box.width, box.y + y * box.height);

  // Beside the things nothing is taken; on one, that one is.
  await press(0.5, 0.9);
  await page.keyboard.press("x");
  await expect(button(page, "Lift All")).toBeVisible();
  await press(0.25, 0.5);
  await expect.poll(async () => (await picture(page, 2))?.item?.lift?.at).toHaveLength(1);
  const alone = await picture(page, 2);
  expect(alone?.item?.lift?.at).toEqual([{ x: 0.25, y: 0.5 }]);
  expect(alone?.w).toBeCloseTo(before.w * 0.3, 1);
  expect(alone?.x).toBeCloseTo(before.x + before.w * 0.1, 1);
  await expect(button(page, "Put Back")).toBeVisible();

  // Its background is gone for the pointer too: a press in a corner of its box is on the picture under
  // it, a press on the thing is on the thing.
  await page.keyboard.press("Escape");
  await expect(selected(page)).toHaveCount(0);
  await press(0.115, 0.23);
  await expect(selected(page)).toHaveAttribute("data-node-id", id(1));
  await press(0.25, 0.5);
  await expect(selected(page)).toHaveAttribute("data-node-id", id(2));

  await button(page, "Put Back").click();
  await expect.poll(async () => (await picture(page, 2))?.item?.lift).toBeUndefined();
  const back = await picture(page, 2);
  expect(back).toMatchObject({
    x: before.x,
    y: before.y,
    w: before.w,
    h: before.h,
  });

  // Both at once, and one undo.
  await button(page, "Lift").click();
  await button(page, "Lift All").click();
  await expect.poll(async () => (await picture(page, 2))?.item?.lift?.at).toHaveLength(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await picture(page, 2))?.item).toEqual(back?.item);

  // Presented, and on its cover, the board shows it lifted as well.
  await button(page, "Lift").click();
  await button(page, "Lift All").click();
  await expect.poll(async () => (await picture(page, 2))?.item?.lift?.at).toHaveLength(2);
  await board(page).getByRole("button", { name: "Present", exact: true }).click();
  await expect(page.locator(".sq-board[data-presenting] .sq-node[data-cutout]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-board[data-presenting]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(board(page)).toHaveCount(0);
  const cover = page.getByRole("list", { name: "Boards" }).locator(".sq-node[data-cutout]");
  await expect(cover).toHaveCount(1);
});

test("in the open picture one is chosen and copied, the other dragged out, and Escape puts it all back", async ({
  page,
}) => {
  await openStory(page, "app-boards--open-lift");
  await expect(surface(page)).not.toHaveAttribute("data-moving");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const lift = page.getByRole("button", { name: "Lift Out of Its Picture" });
  // Also while the picture still flies.
  await lift.click();
  const bar = page.getByRole("group", { name: "Lift", exact: true });
  await expect(bar.getByRole("button", { name: "Copy All" })).toBeFocused();

  const things = page.getByRole("group", { name: "Lifted out" }).getByRole("button");
  await things.nth(0).click();
  await expect(bar).toContainText("1 chosen");
  await bar.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(bar.getByRole("button", { name: "Copied" })).toBeVisible();

  // The other is not among the chosen, so it goes alone, held where it was taken.
  const other = await things.nth(1).boundingBox();
  if (!other) throw new Error("not on screen");
  await page.mouse.move(other.x + other.width / 2, other.y + other.height / 4);
  await page.mouse.down();
  await page.mouse.move(other.x + other.width / 2 + 20, other.y + other.height / 4, { steps: 4 });
  await page.mouse.up();
  const asked = async () =>
    (await page.evaluate(() => window.__boards?.lifted))?.filter(({ what }) => what !== "ready");
  await expect.poll(asked).toMatchObject([
    { what: "copy", of: { at: [{ x: 0.25, y: 0.5 }] } },
    { what: "dragOut", of: { at: [{ x: 0.75, y: 0.5 }] }, grab: { x: expect.closeTo(0.5, 1) } },
  ]);

  // Only the lifting ends: the picture is still open.
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(lift).toBeVisible();
});
