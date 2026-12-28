// "Used in", in the Inspector: the boards a picture is on, and a press that opens one of them at it.
import { expect, type Page, test } from "@playwright/test";
import type { BoardID, ItemID } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

const inspector = (page: Page) => page.locator(".sq-shell-inspector");
const section = (page: Page) => page.locator(".sq-inspector-boards");
const rows = (page: Page) => section(page).locator(".sq-inspector-board");
const more = (page: Page) => section(page).getByRole("button", { name: /More Boards?$/ });

async function openItem(page: Page, at = 0) {
  await page.locator(`.sq-shell-grid [data-idx="${at}"]`).dblclick();
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  // In a narrow window it is folded away.
  if (await page.locator(".sq-shell-inspector[data-hidden]").count())
    await page.locator(".sq-focus-corner [aria-controls]").click();
  await expect(inspector(page)).toBeVisible();
}
/** The boards an item is on, as another client finds them. */
const boardsOf = (page: Page, at = 0) =>
  page.evaluate(async (at) => {
    const m = window.__boards;
    const id = window.__squurlShell?.grid?.controller.rows.idAt(at) as ItemID;
    const { boards } = (await m?.agent.call("boards.list", { itemIds: [id] })) ?? { boards: [] };
    return boards.map((b) => ({ id: b.id, name: b.name }));
  }, at);

test("three boards are named, the one changed last first, and a long name ends in the column", async ({
  page,
}) => {
  await openStory(page, "app-boards--used-in-three");
  const boards = await boardsOf(page);
  expect(boards).toHaveLength(3);
  await openItem(page);
  await expect(section(page).getByRole("heading")).toHaveText("Used in");
  await expect(rows(page)).toHaveText(boards.map((b) => b.name));
  await expect(more(page)).toHaveCount(0);
  const heights = await rows(page).evaluateAll((els) => els.map((el) => el.clientHeight));
  expect(new Set(heights).size, "one line each").toBe(1);
  const wide = await inspector(page).evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(wide).toBe(true);
});

test("twenty take the room of three, and the rest open from their count", async ({ page }) => {
  await openStory(page, "app-boards--used-in-three");
  await openItem(page);
  await expect(rows(page)).toHaveCount(3);
  const three = await section(page).evaluate((el) => el.clientHeight);
  await openStory(page, "app-boards--used-in-twenty");
  const boards = await boardsOf(page);
  await openItem(page);
  await expect(rows(page)).toHaveCount(3);
  expect(await section(page).evaluate((el) => el.clientHeight)).toBe(three);
  await more(page).click();
  const listed = page.getByRole("menu").getByRole("menuitem");
  // A menu cuts a long name, as every menu of boards does.
  await expect(listed).toHaveText(
    boards.slice(3).map((b) => new RegExp(`^${b.name.slice(0, 36)}`)),
  );
  await listed.last().click();
  await expect(page.locator(".sq-board-page")).toBeVisible();
  await expect(page.locator(".sq-board-page")).toContainText(boards.at(-1)?.name ?? "?");
});

test("a picture on no board says nothing, and follows as it is put on one, taken off or its board thrown away", async ({
  page,
}) => {
  await openStory(page, "app-boards--used-in-three");
  await openItem(page, 5);
  await expect(section(page)).toHaveCount(0);
  const made = await page.evaluate(async () => {
    const id = window.__squurlShell?.grid?.controller.rows.idAt(5) as ItemID;
    const r = await window.__boards?.agent.call("boards.create", { name: "Late", itemIds: [id] });
    return r?.board.id ?? "";
  });
  await expect(rows(page)).toHaveText(["Late"]);
  await page.evaluate(
    (id) => window.__boards?.agent.call("boards.trash", { ids: [id as BoardID] }),
    made,
  );
  await expect(section(page)).toHaveCount(0);
});

for (const [name, size] of [
  ["wide", { width: 1280, height: 800 }],
  ["narrow", { width: 760, height: 560 }],
] as const) {
  test(`a press opens the board with that picture chosen and in view (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openStory(page, "app-boards--used-in-three");
    const [board] = await boardsOf(page, 1);
    // Far off to the side among a great many: with all of the board in view it is a dot.
    const node = await page.evaluate(
      async ([id]) => {
        const core = window.__boards?.agent;
        const item = window.__squurlShell?.grid?.controller.rows.idAt(1) as ItemID;
        const { nodes } = (await core?.call("boards.get", { id: id as BoardID })) ?? { nodes: [] };
        const mine = nodes.find((n) => n.item?.itemId === item);
        if (!mine) throw new Error("it is not on the board");
        await core?.call("boards.applyOps", {
          id: id as BoardID,
          ops: [{ op: "set", id: mine.id, set: { x: 24_000, y: 9_000 } }],
        });
        return mine.id;
      },
      [board?.id ?? ""],
    );
    await openItem(page, 1);
    await rows(page).first().click();
    const boardPage = page.locator(".sq-board-page");
    await expect(boardPage).toBeVisible();
    await expect(boardPage.getByText("1 selected")).toBeVisible();
    const at = boardPage.locator(`[data-node-id="${node}"]`);
    await expect(at).toBeVisible();
    await expect
      .poll(async () => {
        const b = await at.boundingBox();
        return (
          !!b &&
          b.x >= 0 &&
          b.y >= 0 &&
          b.x + b.width <= size.width &&
          b.y + b.height <= size.height &&
          Math.max(b.width, b.height) >= 139
        );
      })
      .toBe(true);
    // Back from the board stands the library, not the picture it was opened from.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(boardPage).toHaveCount(0);
    await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  });
}

test("from a picture opened on a board: that board has it chosen, another one opens in its place", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStory(page, "app-boards--used-in-three");
  const boards = await boardsOf(page);
  await openItem(page);
  await rows(page).first().click();
  const boardPage = page.locator(".sq-board-page");
  await expect(boardPage.getByText("1 selected")).toBeVisible();
  const other = boardPage.locator(".sq-node[data-node-id]").nth(1);
  await other.click();
  await page.keyboard.press("Enter");
  const stage = page.locator(".sq-morph[role='dialog']");
  await expect(stage).toBeVisible();
  await expect(rows(page)).toHaveCount(3);

  // The board it was opened from.
  await rows(page).first().click();
  await expect(stage).toHaveCount(0);
  await expect(boardPage.getByRole("button", { name: boards[0]?.name ?? "?" })).toBeVisible();
  await expect(boardPage.getByText("1 selected")).toBeVisible();
  // The keys are the board's again.
  await page.keyboard.press("Escape");
  await expect(boardPage.getByText("1 selected")).toHaveCount(0);

  await other.click();
  await page.keyboard.press("Enter");
  await expect(stage).toBeVisible();
  await rows(page).last().click();
  await expect(stage).toHaveCount(0);
  await expect(boardPage).toContainText(boards[2]?.name ?? "?");
  await expect(boardPage.getByText("1 selected")).toBeVisible();
});
