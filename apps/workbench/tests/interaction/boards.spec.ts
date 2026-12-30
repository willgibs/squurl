import { expect, type Page, test } from "@playwright/test";
import type { BoardID, BoardNode, ItemID, NodeID } from "@squurl/api/types";
import { pauseAhead } from "../helpers/clock.ts";
import { openStory } from "../helpers/story.ts";

declare global {
  interface Window {
    __again?: Promise<boolean>;
  }
}

// What a person does with boards, measured by what the core was sent and by what is on the board in
// the core afterwards; what is on screen only where that is the point.

const page_ = (page: Page) => page.getByRole("list", { name: "Boards" });
const cards = (page: Page) => page_(page).getByRole("listitem");
const card = (page: Page, name: string) =>
  page_(page).getByRole("link", { name: new RegExp(`^${name},`) });
const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
/** The board itself, not the library that may stand beside it. */
const surface = (page: Page) => board(page).locator(".sq-board-host").getByRole("listbox");
const bar = (page: Page) => board(page).locator(".sq-board-bar");
const nameButton = (page: Page) => board(page).locator(".sq-board-name-button");
/** An item of the board, opened large over it. */
const large = (page: Page) => page.locator(".sq-morph[role='dialog']");
const toast = (page: Page, words: string | RegExp) => page.getByText(words, { exact: true });

interface OnBoard {
  name: string;
  trashed: boolean;
  nodes: BoardNode[];
}
/** The board of this name (or the last changed) as the core has it now. */
const inCore = (page: Page, name?: string): Promise<OnBoard> =>
  page.evaluate(async (wanted) => {
    const m = window.__boards;
    if (!m) throw new Error("no story");
    const lists = await Promise.all([
      m.client.call("boards.list", {}),
      m.client.call("boards.list", { trashed: true }),
    ]);
    const all = lists.flatMap((l) => l.boards);
    const found = wanted === undefined ? all[0] : all.find((b) => b.name === wanted);
    if (!found) throw new Error(`no board ${wanted}`);
    const { nodes } = await m.client.call("boards.get", { id: found.id });
    return { name: found.name, trashed: found.trashedAt !== undefined, nodes };
  }, name);
/** What the window sent that changes something, since the last `forget`. */
const sent = (page: Page) =>
  page.evaluate(() =>
    (window.__boards?.sent ?? [])
      .filter(
        (s) =>
          /^(boards|history|items|collections)\./.test(s.command) &&
          !/\.(list|get|query|media|similar|imageText)$/.test(s.command),
      )
      .map((s) => s.command),
  );
const forget = (page: Page) =>
  page.evaluate(() => {
    if (window.__boards) window.__boards.sent.length = 0;
  });
const at = (nodes: BoardNode[], id: NodeID | undefined) => nodes.find((n) => n.id === id);
const picture = (page: Page, id: string) => board(page).locator(`[data-node-id="${id}"]`);
async function middle(page: Page, id: string): Promise<{ x: number; y: number }> {
  const box = await picture(page, id).boundingBox();
  if (!box) throw new Error("not on screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/** Until the view has stopped traveling. */
async function still(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await expect(surface(page)).not.toHaveAttribute("data-moving");
}
async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-boards--${story}`);
  if (/^open|^gone/.test(story)) {
    await expect(surface(page)).toBeFocused();
    await still(page);
  }
}
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
}

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test("Boards is a page: ⌘3 goes there, each cover is its board, and the arrows walk them", async ({
  page,
}) => {
  await open(page, "library");
  await page.keyboard.press("Meta+3");
  await expect(cards(page)).toHaveCount(3);
  await expect(card(page, "Poster wall")).toHaveAccessibleName(/^Poster wall, 12 things, edited /);
  // The cover has everything that is on the board.
  const wall = cards(page).filter({ hasText: "Poster wall" });
  await expect(wall.locator(".sq-board-cover .sq-node--item img")).toHaveCount(6);
  await expect(wall.locator(".sq-board-cover .sq-node--color")).toHaveCount(5);
  await card(page, "Birds and blossom").focus();
  await page.keyboard.press("ArrowRight");
  await expect(card(page, "Letterforms")).toBeFocused();
  await page.keyboard.press("End");
  await expect(card(page, "Poster wall")).toBeFocused();
  // One Tab stop for them all.
  expect(await page_(page).locator('a[tabindex="0"]').count()).toBe(1);
  // By name, and the choice is kept.
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Name" }).click();
  await expect(page_(page).getByRole("link").first()).toHaveAccessibleName(/^Birds/);
  await expect(page.getByRole("navigation", { name: "Boards" }).getByRole("link")).toHaveCount(3);
});

test("a board opens from its cover, takes the whole window, and Escape goes back to its cover", async ({
  page,
}) => {
  await open(page, "page");
  await forget(page);
  await card(page, "Poster wall").focus();
  await page.keyboard.press("Enter");
  await expect(board(page)).toHaveAccessibleName("Board Poster wall");
  await expect(surface(page)).toBeFocused();
  await still(page);
  // Nothing behind it can be reached.
  await expect(page.locator(".sq-shell-grid-area")).toHaveAttribute("inert", "");
  await expect(page.locator(".sq-shell-toolbar-wrap")).toHaveCSS("opacity", "0");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-board-page")).toHaveCount(0);
  await expect(card(page, "Poster wall")).toBeFocused();
  // To look at a board is no edit.
  expect(await sent(page)).toEqual([]);
});

// The first click opens it. Where the board stands by the second, that one is on the board.
for (const over of ["ground", "a picture"])
  test(`a double click that opens a board does nothing on it, with ${over} under the pointer`, async ({
    page,
  }) => {
    await open(page, "page");
    const name = "Poster wall";
    const press = async (clickCount: number) => {
      await page.mouse.down({ clickCount });
      await page.mouse.up({ clickCount });
    };
    // Where on the cover it has to be pressed for that to lie under it once the board is open.
    const cover = await card(page, name).boundingBox();
    if (!cover) throw new Error("no cover");
    await card(page, name).click();
    await still(page);
    const spot = await page.evaluate(
      ([x, y, w, h, wanted]) => {
        for (let i = 1; i < 400; i++) {
          const at = [x + (w * (i % 20)) / 20, y + (h * Math.floor(i / 20)) / 20] as const;
          const under = document.elementFromPoint(...at);
          if (!under?.closest(".sq-board-host")) continue;
          if (Boolean(under.closest("[data-node-id]")) === (wanted === "a picture")) return at;
        }
        return null;
      },
      [cover.x, cover.y, cover.width, cover.height, over] as const,
    );
    if (!spot) throw new Error(`no ${over} where the cover was`);
    await page.keyboard.press("Escape");
    await expect(board(page)).toHaveCount(0);
    await forget(page);

    await page.mouse.move(...spot);
    await press(1);
    await still(page);
    await press(2);
    await expect(surface(page).locator("[aria-selected='true']")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Text" })).toHaveCount(0);
    await expect(large(page)).toHaveCount(0);
    expect(await sent(page)).toEqual([]);
    // One that begins here is the board's own.
    await page.mouse.dblclick(...spot);
    await expect(
      over === "ground" ? page.getByRole("textbox", { name: "Text" }) : large(page),
    ).toBeVisible();
  });

test("New Board from a selection: the pictures land in their order, the name is ready to type, and one Undo takes it all back", async ({
  page,
}) => {
  await open(page, "selected");
  const chosen = await page.evaluate(async () => {
    const m = window.__boards;
    const rows = (await m?.client.call("items.query", {}))?.rows ?? [];
    return rows.slice(0, 5).map((r) => r[0]);
  });
  await forget(page);
  await page.getByRole("button", { name: "Add to Board" }).click();
  await page.getByRole("menuitem", { name: "New Board" }).click();
  const field = board(page).getByRole("textbox", { name: "Board name" });
  await expect(field).toBeFocused();
  await page.keyboard.type("Spring");
  await page.keyboard.press("Enter");
  await expect(nameButton(page)).toHaveText("Spring");
  await expect(surface(page)).toBeFocused();
  await expect.poll(async () => (await inCore(page)).name).toBe("Spring");
  const made = await inCore(page, "Spring");
  expect(made.nodes.map((n) => n.item?.itemId)).toEqual(chosen);
  expect(await sent(page)).toEqual(["boards.create", "boards.update"]);
  await page.keyboard.press("Meta+z");
  await expect(page.locator(".sq-board-page")).toHaveCount(0);
  const names = await page.evaluate(async () =>
    (await window.__boards?.client.call("boards.list", {}))?.boards.map((b) => b.name),
  );
  expect(names).toEqual(["Birds and blossom", "Letterforms", "Poster wall"]);
  // Back in the library, where the grid shows its cards again.
  await expect(page.locator(".sq-grid-card").first()).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        [...document.querySelectorAll(".sq-grid-card")].filter(
          (c) => getComputedStyle(c).visibility === "hidden" || getComputedStyle(c).opacity === "0",
        ).length,
    ),
  ).toBe(0);
});

test("⇧⌘N makes an empty board where nothing is selected, and Escape keeps its name", async ({
  page,
}) => {
  await open(page, "none");
  await expect(page.getByRole("heading", { name: "No boards yet" })).toBeVisible();
  await page.keyboard.press("Meta+Shift+n");
  await expect(board(page).getByRole("textbox", { name: "Board name" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(nameButton(page)).toHaveText("Untitled");
  await expect(board(page).getByRole("heading", { name: "Drag something here" })).toBeVisible();
  await expect(surface(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cards(page)).toHaveCount(1);
  expect((await inCore(page)).nodes).toEqual([]);
});

for (const by of ["the mouse", "the keys"])
  test(`Rename in an open board's name, by ${by}: the field keeps the focus, however late the menu gives it back`, async ({
    page,
  }) => {
    await open(page, "open");
    if (by === "the mouse") await nameButton(page).click();
    else {
      await nameButton(page).focus();
      await page.keyboard.press("Enter");
    }
    const rename = page.getByRole("menuitem", { name: "Rename" });
    await expect(rename).toBeVisible();
    // A menu asks where the focus goes, and moves it there a moment later. On a busy Mac a field can
    // come in between. Here it always would: what is put off for a moment takes a while, and what
    // the menu does with the focus takes longer still.
    await page.addStyleTag({ content: ".sq-menu { transition: none !important }" });
    await page.evaluate(() => {
      const { setTimeout: wait } = window;
      window.setTimeout = ((run: TimerHandler, ms = 0, ...rest: unknown[]) =>
        wait(run, ms < 10 ? 150 : ms, ...rest)) as typeof window.setTimeout;
      const { focus } = HTMLElement.prototype;
      HTMLElement.prototype.focus = function (options) {
        if (this.matches("input, textarea, [role='menuitem']")) focus.call(this, options);
        else wait(() => focus.call(this, options), 400);
      };
    });
    if (by === "the mouse") await rename.click();
    else {
      await expect(rename).toBeFocused();
      await page.keyboard.press("Enter");
    }
    await expect(page.getByRole("menu")).toHaveCount(0);
    const field = board(page).getByRole("textbox", { name: "Board name" });
    await expect(field).toBeFocused();
    // Guard: what would take the focus away again does so after 400 ms.
    await page.waitForTimeout(700);
    await expect(field).toBeFocused();
    await page.keyboard.type("Autumn wall");
    await page.keyboard.press("Enter");
    await expect(nameButton(page)).toHaveText("Autumn wall");
    expect((await inCore(page, "Autumn wall")).trashed).toBe(false);
  });

test("a collection's menu makes a board of everything in it", async ({ page }) => {
  await open(page, "library");
  await page.keyboard.press("Meta+2");
  const link = page.getByRole("list", { name: "Collections" }).getByRole("link", {
    name: /^Posters,/,
  });
  const count = Number(/, (\d+) items/.exec((await link.getAttribute("aria-label")) ?? "")?.[1]);
  await link.click({ button: "right" });
  await page.getByRole("menuitem", { name: "New Board from Collection" }).click();
  await expect(board(page)).toBeVisible();
  await expect.poll(async () => (await inCore(page)).nodes.length).toBe(count);
  expect(await sent(page)).toEqual(["boards.create"]);
});

test("Add to Board puts the selection on a board that is there, from the bar and by dropping it on the sidebar", async ({
  page,
}) => {
  await open(page, "selected");
  const before = (await inCore(page, "Letterforms")).nodes.length;
  await forget(page);
  await page.getByRole("button", { name: "Add to Board" }).click();
  await page.getByRole("menuitem", { name: "Letterforms" }).click();
  await expect(toast(page, "Added 5 items to Letterforms.")).toBeVisible();
  expect((await inCore(page, "Letterforms")).nodes).toHaveLength(before + 5);
  // The library stays where it is.
  await expect(board(page)).toHaveCount(0);
  const row = page
    .getByRole("navigation", { name: "Boards" })
    .getByRole("link", { name: "Poster wall" });
  const to = await row.boundingBox();
  const from = await page.locator('.sq-grid-card[data-idx="1"]').boundingBox();
  if (!to || !from) throw new Error("not on screen");
  const wall = (await inCore(page, "Poster wall")).nodes.length;
  await page.mouse.move(from.x + 60, from.y + 60);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 90, { steps: 5 });
  await page.mouse.move(to.x + 60, to.y + 12, { steps: 8 });
  await expect(
    page.locator(".sq-drag-label", { hasText: "Add 5 items to Poster wall" }),
  ).toBeVisible();
  await page.mouse.up();
  await expect.poll(async () => (await inCore(page, "Poster wall")).nodes.length).toBe(wall + 5);
  expect(await sent(page)).toEqual(["boards.addItems", "boards.addItems"]);
});

test("a drag moves a picture; ⌘Z and ⇧⌘Z go through the core's history and back", async ({
  page,
}) => {
  await open(page, "open");
  const { nodes } = await inCore(page, "Poster wall");
  const id = nodes.find((n) => n.item)?.id as NodeID;
  const was = at(nodes, id) as BoardNode;
  await forget(page);
  await drag(page, await middle(page, id), 140, -30);
  await expect
    .poll(async () => at((await inCore(page, "Poster wall")).nodes, id)?.x)
    .not.toBe(was.x);
  const moved = at((await inCore(page, "Poster wall")).nodes, id) as BoardNode;
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => at((await inCore(page, "Poster wall")).nodes, id)?.x).toBe(was.x);
  await page.keyboard.press("Meta+Shift+z");
  await expect.poll(async () => at((await inCore(page, "Poster wall")).nodes, id)?.x).toBe(moved.x);
  expect(await sent(page)).toEqual(["boards.applyOps", "history.undo", "history.undo"]);
  // On the library's page the same keys pass over what was done on the board.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-board-page")).toHaveCount(0);
  await page.keyboard.press("Meta+z");
  expect(at((await inCore(page, "Poster wall")).nodes, id)?.x).toBe(moved.x);
});

test("⌘Z right after a gesture undoes that gesture, not the one before", async ({ page }) => {
  await open(page, "open");
  const { nodes } = await inCore(page, "Poster wall");
  const [a, b] = nodes.filter((n) => n.item).map((n) => n.id) as [NodeID, NodeID];
  await surface(page).focus();
  await page.mouse.click((await middle(page, a)).x, (await middle(page, a)).y);
  await page.keyboard.press("ArrowRight");
  await page.mouse.click((await middle(page, b)).x, (await middle(page, b)).y);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Meta+z");
  await expect
    .poll(async () => at((await inCore(page, "Poster wall")).nodes, b)?.y)
    .toBe(at(nodes, b)?.y);
  expect(at((await inCore(page, "Poster wall")).nodes, a)?.x).not.toBe(at(nodes, a)?.x);
});

test("an undo is refused, in words, once another client has changed the same thing", async ({
  page,
}) => {
  await open(page, "open");
  const { nodes } = await inCore(page, "Poster wall");
  const id = nodes.find((n) => n.item)?.id as NodeID;
  await drag(page, await middle(page, id), 100, 0);
  await expect
    .poll(async () => at((await inCore(page, "Poster wall")).nodes, id)?.x)
    .not.toBe(at(nodes, id)?.x);
  await page.evaluate(async (node) => {
    const m = window.__boards;
    const id = (await m?.client.call("boards.list", {}))?.boards.find(
      (b) => b.name === "Poster wall",
    )?.id as BoardID;
    await m?.agent.call("boards.applyOps", {
      id,
      ops: [{ op: "set", id: node as NodeID, set: { x: 77, y: 88 } }],
    });
  }, id);
  await page.keyboard.press("Meta+z");
  await expect(page.getByText(/^Could not undo: .*changed.*\.$/)).toBeVisible();
  expect(at((await inCore(page, "Poster wall")).nodes, id)).toMatchObject({ x: 77, y: 88 });
});

test("the bar acts on what is chosen: order, crop, remove, which leaves the library alone", async ({
  page,
}) => {
  await open(page, "open");
  const { nodes } = await inCore(page, "Poster wall");
  const pictures = nodes.filter((n) => n.item);
  const [a, b] = pictures.map((n) => n.id) as [NodeID, NodeID];
  await expect(bar(page).getByRole("toolbar", { name: "Tools" })).toBeVisible();
  const pa = await middle(page, a);
  await page.mouse.click(pa.x, pa.y);
  await expect(bar(page)).toContainText("1 selected");
  await forget(page);
  await bar(page).getByRole("button", { name: "Order" }).click();
  await page.getByRole("menuitem", { name: "Bring to Front" }).click();
  await expect
    .poll(async () => {
      const now = (await inCore(page, "Poster wall")).nodes;
      return Math.max(...now.map((n) => n.z)) === at(now, a)?.z;
    })
    .toBe(true);
  // Crop: there is nothing to take back yet; the right edge is pulled in, and Done sends it once.
  await bar(page).getByRole("button", { name: "Crop" }).click();
  await expect(bar(page).getByRole("button", { name: "Whole Picture" })).toBeDisabled();
  const box = await picture(page, a).boundingBox();
  if (!box) throw new Error("not on screen");
  await drag(page, { x: box.x + box.width, y: box.y + box.height / 2 }, -50, 0);
  await expect(bar(page).getByRole("button", { name: "Whole Picture" })).toBeEnabled();
  await bar(page).getByRole("button", { name: "Done" }).click();
  await expect
    .poll(async () => at((await inCore(page, "Poster wall")).nodes, a)?.item?.crop?.w ?? 1)
    .toBeLessThan(1);
  // Two together, off the board.
  await page.keyboard.down("Shift");
  const pb = await middle(page, b);
  await page.mouse.click(pb.x, pb.y);
  await page.keyboard.up("Shift");
  await expect(bar(page)).toContainText("2 selected");
  await bar(page).getByRole("button", { name: "Remove" }).click();
  await expect
    .poll(async () => (await inCore(page, "Poster wall")).nodes.length)
    .toBe(nodes.length - 2);
  expect(await sent(page)).toEqual(["boards.applyOps", "boards.applyOps", "boards.applyOps"]);
  const items = pictures.slice(0, 2).map((n) => n.item?.itemId as ItemID);
  const kept = await page.evaluate(
    async (ids) => (await window.__boards?.client.call("items.get", { ids }))?.items,
    items,
  );
  expect(kept?.map((i) => i.trashedAt)).toEqual([undefined, undefined]);
  await expect(surface(page)).toBeFocused();
});

test("Return opens an item in the focused view, its arrows walk the board, and Escape comes back to the board as it was", async ({
  page,
}) => {
  await open(page, "open");
  const { nodes } = await inCore(page, "Poster wall");
  const [a, b] = nodes.filter((n) => n.item).map((n) => n.id) as [NodeID, NodeID];
  await board(page).getByRole("button", { name: "Zoom In" }).click();
  await still(page);
  const pa = await middle(page, a);
  await page.mouse.click(pa.x, pa.y);
  const place = await picture(page, a).boundingBox();
  await forget(page);
  await page.keyboard.press("Enter");
  const stage = page.locator(".sq-morph[role='dialog']");
  await expect(stage).toBeVisible();
  await expect(page.locator(".sq-focus-counter")).toContainText("1");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
  await expect(surface(page)).toBeFocused();
  // The one it had stepped to is chosen, and nothing has moved.
  await expect(picture(page, b)).toHaveAttribute("aria-selected", "true");
  expect(await picture(page, a).boundingBox()).toEqual(place);
  expect(await sent(page)).toEqual([]);
});

test("the controls leave after two seconds of stillness, and stay while something is chosen", async ({
  page,
}) => {
  await page.clock.install();
  await open(page, "open");
  const controls = board(page).locator(".sq-board-controls");
  await pauseAhead(page);
  await page.mouse.move(640, 700);
  await expect(controls).not.toHaveAttribute("data-idle");
  await page.clock.runFor(1500);
  await expect(controls).not.toHaveAttribute("data-idle");
  await page.clock.runFor(1000);
  await expect(controls).toHaveAttribute("data-idle", "true");
  await page.mouse.move(650, 700);
  await expect(controls).not.toHaveAttribute("data-idle");
  const { nodes } = await inCore(page, "Poster wall");
  const p = await middle(page, nodes.find((n) => n.item)?.id as string);
  await page.mouse.click(p.x, p.y);
  await page.clock.runFor(6000);
  await expect(controls).not.toHaveAttribute("data-idle");
  await page.keyboard.press("Escape");
  await page.mouse.move(640, 780);
  await page.clock.runFor(4500);
  await expect(controls).toHaveAttribute("data-idle", "true");
});

test("an item in the Trash stays, faded, with Restore; one deleted forever leaves an empty place without a name", async ({
  page,
}) => {
  await open(page, "gone");
  const { nodes } = await inCore(page, "Poster wall");
  const things = board(page).getByRole("option");
  await expect(things).toHaveCount(12);
  const gone = nodes.find((n) => n.item && !n.item.itemId)?.id as NodeID;
  await expect(picture(page, gone)).toHaveAccessibleName(/^((?!Moderne).)*$/);
  await expect(picture(page, gone).locator("img")).toHaveCount(0);
  const trashed = nodes.find((n) => n.item?.itemId)?.id as NodeID;
  await expect(picture(page, trashed)).toHaveAccessibleName(/In the Trash, /);
  const p = await middle(page, trashed);
  await page.mouse.click(p.x, p.y);
  await forget(page);
  await bar(page).getByRole("button", { name: "Restore" }).click();
  await expect(toast(page, "Restored 1 item.")).toBeVisible();
  await expect(picture(page, trashed)).not.toHaveAccessibleName(/In the Trash/);
  await expect(bar(page).getByRole("button", { name: "Restore" })).toHaveCount(0);
  // The board itself was not changed.
  expect(await sent(page)).toEqual(["items.restore"]);
});

test("a board goes to the Trash and comes back from it; Empty Trash takes boards too", async ({
  page,
}) => {
  await open(page, "page");
  await card(page, "Letterforms").focus();
  await page.keyboard.press("Backspace");
  await expect(cards(page)).toHaveCount(2);
  await expect(card(page, "Poster wall")).toBeFocused();
  expect((await inCore(page, "Letterforms")).trashed).toBe(true);
  await page.getByRole("link", { name: "Trash", exact: true }).click();
  const row = page.getByRole("list", { name: "Boards in the Trash" });
  await row.getByRole("button", { name: /^Letterforms, board, / }).click();
  await page.getByRole("menuitem", { name: "Restore" }).click();
  await expect(row).toHaveCount(0);
  await expect.poll(async () => (await inCore(page, "Letterforms")).trashed).toBe(false);

  await page.keyboard.press("Meta+3");
  await card(page, "Poster wall").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(cards(page)).toHaveCount(2);
  await page.getByRole("link", { name: "Trash", exact: true }).click();
  await page.getByRole("button", { name: "Empty Trash…" }).click();
  const question = page.getByRole("dialog", { name: "Empty the Trash?" });
  await expect(question).toContainText("The only board in the Trash will be deleted forever");
  await forget(page);
  await question.getByRole("button", { name: "Empty Trash" }).click();
  await expect(toast(page, "Deleted 1 board forever.")).toBeVisible();
  expect(await sent(page)).toEqual(["items.emptyTrash", "boards.deleteForever"]);
  await expect(page.getByRole("heading", { name: "The Trash is empty" })).toBeVisible();
});

test("what another client does to an open board shows, and one it takes away closes and says who", async ({
  page,
}) => {
  await open(page, "open");
  const { nodes } = await inCore(page, "Poster wall");
  const id = nodes.find((n) => n.item)?.id as NodeID;
  const before = await picture(page, id).boundingBox();
  const byAgent = (what: "move" | "trash" | "rename") =>
    page.evaluate(
      async ({ what, node }) => {
        const m = window.__boards;
        const list = (await m?.client.call("boards.list", {}))?.boards ?? [];
        const id = list.find((b) => /wall/.test(b.name))?.id as BoardID;
        if (what === "trash") await m?.agent.call("boards.trash", { ids: [id] });
        else if (what === "rename")
          await m?.agent.call("boards.update", { id, name: "The long wall" });
        else
          await m?.agent.call("boards.applyOps", {
            id,
            ops: [{ op: "set", id: node as NodeID, set: { x: 400, y: 900 } }],
          });
      },
      { what, node: id },
    );
  await byAgent("move");
  await expect
    .poll(async () => (await picture(page, id).boundingBox())?.y ?? 0)
    .toBeGreaterThan((before?.y ?? 0) + 200);
  await byAgent("rename");
  await expect(nameButton(page)).toHaveText("The long wall");
  await byAgent("trash");
  await expect(page.locator(".sq-board-page")).toHaveCount(0);
  await expect(page.getByText(/Claude Desktop.* moved The long wall to Trash\.$/)).toBeVisible();
  await expect(cards(page)).toHaveCount(2);
});

test("a window closed and opened again shows the board as it was left", async ({ page }) => {
  await open(page, "page");
  await card(page, "Poster wall").click();
  await expect(surface(page)).toBeFocused();
  await still(page);
  const { nodes } = await inCore(page, "Poster wall");
  const id = nodes.find((n) => n.item)?.id as NodeID;
  await drag(page, await middle(page, id), 60, 40);
  await page.keyboard.press("Escape");
  await board(page).getByRole("button", { name: "Zoom In" }).click();
  await board(page).getByRole("button", { name: "Zoom In" }).click();
  await still(page);
  const left = await picture(page, id).boundingBox();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-board-page")).toHaveCount(0);
  await page.evaluate(() => window.__boards?.again());
  await expect(cards(page)).toHaveCount(3);
  await card(page, "Poster wall").click();
  await expect(surface(page)).toBeFocused();
  await still(page);
  const now = await picture(page, id).boundingBox();
  expect(Math.abs((now?.x ?? 0) - (left?.x ?? 99))).toBeLessThan(3);
  expect(Math.abs((now?.width ?? 0) - (left?.width ?? 99))).toBeLessThan(2);
});

test("under Reduce Motion a board opens where it stays", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "selected");
  await page.keyboard.press("Meta+Shift+n");
  await expect(board(page)).toBeVisible();
  const first = board(page).locator(".sq-node--item").first();
  const once = await first.boundingBox();
  await still(page);
  expect(await first.boundingBox()).toEqual(once);
});

test("when a board closes, the keys go back to where they were before it opened", async ({
  page,
}) => {
  await open(page, "library");
  const row = page
    .getByRole("navigation", { name: "Boards" })
    .getByRole("link", { name: "Letterforms" });
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(surface(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();

  // A new board of a card in the grid gives the focus back to that card.
  const third = page.locator(".sq-grid-card").nth(2);
  await third.click();
  await expect(third).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Shift+n");
  await expect(board(page).getByRole("textbox", { name: "Board name" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(surface(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(third).toBeFocused();
});

test("one thing at a time lies over the page: a board, Rediscover, sorting the Inbox", async ({
  page,
}) => {
  await open(page, "library");
  const rediscover = page.locator(".sq-rediscover");
  const boards = page.getByRole("navigation", { name: "Boards" });
  await boards.getByRole("link", { name: "Letterforms" }).click();
  await expect(surface(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Shift+r");
  await expect(rediscover).toBeVisible();
  await expect(board(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(rediscover).toHaveCount(0);

  await page.getByRole("link", { name: /^Inbox/ }).click();
  await page.getByRole("button", { name: /^Sort/ }).first().click();
  await expect(page.getByRole("navigation", { name: "Add to" })).toBeVisible();
  await boards.getByRole("link", { name: "Letterforms" }).click();
  await expect(surface(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(board(page)).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Add to" })).toHaveCount(0);
});

test("a board that shows everything goes on doing so while things are chosen by keyboard, and as the window changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 640 });
  await open(page, "open");
  const zoom = board(page).locator(".sq-board-percent");
  const fitted = (await zoom.textContent()) ?? "";
  const things = board(page).locator("[data-node-id]");
  const shown = await things.count();
  for (let i = 0; i < shown; i++) await page.keyboard.press("Tab");
  await still(page);
  const allInside = async () => {
    const [w, h] = await page.evaluate(() => [innerWidth, innerHeight] as const);
    const boxes = await things.evaluateAll((all) =>
      all.map((el) => el.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]),
    );
    return boxes.every(([l = 0, t = 0, r = 0, b = 0]) => l >= 0 && t >= 0 && r <= w && b <= h);
  };
  expect(await allInside()).toBe(true);
  // Fitted still: a smaller window shows everything too, and the board opens so again.
  await page.setViewportSize({ width: 560, height: 480 });
  await expect.poll(allInside).toBe(true);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(board(page)).toHaveCount(0);
  await page.setViewportSize({ width: 900, height: 640 });
  await card(page, "Poster wall").click();
  await expect(surface(page)).toBeFocused();
  await still(page);
  await expect(zoom).toHaveText(fitted);
  expect(await allInside()).toBe(true);
});

test("a board opened again while it is still closing takes the keys, and what is done on it is kept", async ({
  page,
}) => {
  await open(page, "open");
  const [first] = (await inCore(page, "Poster wall")).nodes.filter((n) => n.item);
  // Still on its way out: the page of boards is in use already. It is gone 0.3 seconds later, which
  // a busy Mac can take to tell the test of it, so the press waits in the page.
  await page.evaluate(() => {
    window.__again = new Promise((done) => {
      new MutationObserver((_, self) => {
        if (!document.querySelector(".sq-board-page[data-leaving]")) return;
        self.disconnect();
        const link = document.querySelector<HTMLElement>("a[aria-label^='Poster wall,']");
        const at = link?.getBoundingClientRect() ?? new DOMRect();
        const top = document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2);
        const free = link !== null && link.contains(top) && !link.closest("[inert]");
        if (free) link.click();
        done(free);
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
  });
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => window.__again)).toBe(true);
  await expect(surface(page)).toBeFocused();
  await still(page);
  await forget(page);
  const { x, y } = await middle(page, first?.id ?? "");
  await page.mouse.click(x, y);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => sent(page)).toEqual(["boards.applyOps"]);
  const now = at((await inCore(page, "Poster wall")).nodes, first?.id);
  expect(now?.x).toBeGreaterThan(first?.x ?? 0);
});

test("a file that nothing can draw shows its words, on the board and on its cover", async ({
  page,
}) => {
  await open(page, "open");
  await page.evaluate(async () => {
    const m = window.__boards;
    if (!m) throw new Error("no story");
    const { boards } = await m.client.call("boards.list", {});
    const wall = boards.find((b) => b.name === "Poster wall");
    const { outcomes } = await m.client.call("items.add", {
      inputs: [
        {
          kind: "data",
          base64: btoa("a palette"),
          mime: "application/octet-stream",
          fileName: "Palette export.sqx",
        },
      ],
    });
    const [added] = outcomes;
    const id = added?.status === "added" ? added.id : undefined;
    if (!wall || !id) throw new Error("nothing to add");
    await m.client.call("boards.addItems", { id: wall.id, itemIds: [id] });
  });
  const file = (await inCore(page, "Poster wall")).nodes.filter((n) => n.item).at(-1);
  const drawn = picture(page, file?.id ?? "");
  await expect(drawn).toContainText("Palette export");
  await expect(drawn.locator("img")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(card(page, "Poster wall")).toContainText("Palette export");
});

test("a board that shows everything follows what the keys push past its edge, and what is stepped to there", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 640 });
  await open(page, "open");
  const inside = async (id: string) => {
    const box = await picture(page, id).boundingBox();
    return (
      !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 900 && box.y + box.height <= 640
    );
  };
  const first = (await inCore(page, "Poster wall")).nodes.find((n) => n.item)?.id ?? ("" as NodeID);
  await page.evaluate((id) => {
    const m = window.__boards;
    void m?.client.call("boards.list", {}).then(({ boards }) => {
      const wall = boards.find((b) => b.name === "Poster wall");
      // Another client puts one picture far to the right.
      if (wall)
        void m.agent.call("boards.applyOps", {
          id: wall.id,
          ops: [{ op: "set", id: id as NodeID, set: { x: 4000 } }],
        });
    });
  }, first);
  await expect.poll(async () => at((await inCore(page, "Poster wall")).nodes, first)?.x).toBe(4000);
  // What is far out of sight is not in the page: it is there once the view has gone to it.
  const chosen = board(page).locator(`[data-node-id="${first}"][aria-selected="true"]`);
  const things = (await inCore(page, "Poster wall")).nodes.length;
  for (let i = 0; i < things && (await chosen.count()) === 0; i++) await page.keyboard.press("Tab");
  await still(page);
  await expect.poll(() => inside(first)).toBe(true);
  // Pushed on from there, it stays in sight too.
  for (let i = 0; i < 60; i++) await page.keyboard.press("Shift+ArrowRight");
  await still(page);
  await expect.poll(() => inside(first)).toBe(true);
});
