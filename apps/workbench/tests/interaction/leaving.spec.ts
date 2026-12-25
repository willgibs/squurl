import { expect, type Page, test } from "@playwright/test";
import type { BoardNode, NodeID } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

// What somebody is typing as Squurl quits. The Mac app asks the window to leave before the library
// closes, and nobody has pressed Return or gone to another field: every kind of field is typed in
// here and left at that.

/** The Mac app is about to close the library; answers with what is not saved. */
const leave = (page: Page) => page.evaluate(() => window.__leave?.(2000));

const panel = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const stored = (page: Page) =>
  page.evaluate(() => {
    const m = window.__inspectorMock;
    const item = m?.id ? m.library.tables.item.get(m.id) : undefined;
    return { title: item?.title, note: item?.note };
  });

test("a note and a title", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await note.click();
  await note.fill("Half a thought");
  expect((await stored(page)).note).not.toBe("Half a thought");
  expect(await leave(page)).toEqual([]);
  expect((await stored(page)).note).toBe("Half a thought");

  const title = panel(page).getByRole("textbox", { name: "Title" });
  await title.click();
  await title.fill("Half a title");
  expect(await leave(page)).toEqual([]);
  expect((await stored(page)).title).toBe("Half a title");
});

test("a change the library refuses is told by its command, and the words stay in the field", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit");
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await note.click();
  await note.fill("Half a thought");
  await page.evaluate(() => {
    if (window.__inspectorMock) window.__inspectorMock.refuse = "items.update";
  });
  expect(await leave(page)).toEqual(["items.update"]);
  await expect(note).toHaveValue("Half a thought");
});

const words = (page: Page) =>
  page.evaluate(async () => {
    const p = window.__pointed;
    const id = Object.values(p?.ids ?? {})[0];
    if (!p || !id) throw new Error("no story");
    const { items } = await p.client.call("items.get", { ids: Object.values(p.ids) });
    return items.flatMap((i) => i.details ?? []).map((d) => d.words ?? "");
  });
/** The first picture with details, opened. */
async function openPicture(page: Page): Promise<void> {
  await openStory(page, "app-pointed--library");
  await page.evaluate(async () => {
    const p = window.__pointed;
    const grid = window.__squurlShell?.grid?.controller;
    if (!p || !grid) throw new Error("no story");
    const { items } = await p.client.call("items.get", { ids: Object.values(p.ids) });
    const item = items.find((i) => i.kind === "image" && (i.details?.length ?? 0) > 1);
    if (item) grid.setFocus(grid.rows.indexOf(item.id));
  });
  await page.locator(".sq-grid-card[aria-selected='true'], .sq-grid-card[tabindex='0']").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-focus-stage")).toBeVisible();
}

test("what a picture shows", async ({ page }) => {
  await openPicture(page);
  const said = () =>
    page.evaluate(async () => {
      const p = window.__pointed;
      if (!p) throw new Error("no story");
      const { items } = await p.client.call("items.get", { ids: Object.values(p.ids) });
      return items.flatMap((i) => i.description?.words ?? []);
    });
  await page.evaluate(async () => {
    const p = window.__pointed;
    if (!p) throw new Error("no story");
    const { items } = await p.client.call("items.get", { ids: Object.values(p.ids) });
    const seen = items.filter((i) => i.analysis !== undefined);
    await p.agent.call("descriptions.write", {
      descriptions: seen.slice(0, 50).map(({ id }) => ({ id, words: "A lamp" })),
    });
  });
  await page.locator(".sq-inspector-description-words").click();
  await page.getByRole("textbox", { name: "Description" }).fill("Half a lamp");
  expect(await said()).not.toContain("Half a lamp");
  expect(await leave(page)).toEqual([]);
  expect(await said()).toContain("Half a lamp");
});

test("the words of a detail, and those of one that was just drawn", async ({ page }) => {
  await openPicture(page);
  const said = page.locator(".sq-pointed-said").getByRole("textbox").first();
  await said.click();
  await said.fill("Half a remark");
  expect(await words(page)).not.toContain("Half a remark");
  expect(await leave(page)).toEqual([]);
  expect(await words(page)).toContain("Half a remark");

  await page.getByRole("button", { name: "Add a Detail" }).click();
  const picture = await page.locator(".sq-morph-image").boundingBox();
  if (!picture) throw new Error("no picture");
  await page.mouse.move(picture.x + picture.width * 0.4, picture.y + picture.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(picture.x + picture.width * 0.6, picture.y + picture.height * 0.6, {
    steps: 4,
  });
  await page.mouse.up();
  await expect(page.getByRole("textbox", { name: "Words for the detail" })).toBeFocused();
  await page.keyboard.type("Half a new one");
  expect(await leave(page)).toEqual([]);
  expect(await words(page)).toContain("Half a new one");
});

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const onBoard = (page: Page) =>
  page.evaluate(async (): Promise<{ name: string; nodes: BoardNode[] }> => {
    const m = window.__boards;
    const at = (await m?.client.call("boards.list", {}))?.boards[0];
    if (!m || !at) throw new Error("no board");
    return { name: at.name, nodes: (await m.client.call("boards.get", { id: at.id })).nodes };
  });

test("the words on a board, and the last steps by the arrows", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, "app-boards--open");
  const surface = board(page).locator(".sq-board-host").getByRole("listbox");
  await expect(surface).toBeFocused();
  await page.keyboard.press("t");
  await page.mouse.click(1130, 400);
  await page.keyboard.type("Half a line");
  expect(await leave(page)).toEqual([]);
  const written = (await onBoard(page)).nodes.find((n) => n.text?.text === "Half a line");
  expect(written).toBeDefined();

  // Steps are gathered for a moment, and nothing has the keys but the board.
  await surface.focus();
  await page.keyboard.press("ArrowRight");
  const id = written?.id as NodeID;
  const x = async () => (await onBoard(page)).nodes.find((n) => n.id === id)?.x;
  const before = written?.x ?? 0;
  expect(await leave(page)).toEqual([]);
  expect(await x()).toBeGreaterThan(before);
});

test("the name of a board that was just made", async ({ page }) => {
  await openStory(page, "app-boards--none");
  await page.keyboard.press("Meta+Shift+n");
  const name = board(page).getByRole("textbox", { name: "Board name" });
  await expect(name).toBeFocused();
  await page.keyboard.type("Half a name");
  expect((await onBoard(page)).name).not.toBe("Half a name");
  expect(await leave(page)).toEqual([]);
  expect((await onBoard(page)).name).toBe("Half a name");
});

test("the name of a collection", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1500 });
  await openStory(page, "app-collections--playground");
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  const card = page.getByRole("list", { name: "Collections" }).getByRole("link", {
    name: /^Posters,/,
  });
  await card.focus();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Rename Posters" }).fill("Half a name");
  expect(await leave(page)).toEqual([]);
  const names = await page.evaluate(async () =>
    (await window.__collectionsMock?.client.call("collections.list"))?.collections.map(
      (c) => c.name,
    ),
  );
  expect(names).toContain("Half a name");
});

test("the name of a tag, in Settings", async ({ page }) => {
  await openStory(page, "app-settings-in-app--from-general");
  await page.evaluate(async () => {
    // A name that no tag there had: the row of one that is gone can stand a moment longer.
    await window.__settingsMock?.untagAll();
    await window.__settingsMock?.tag("cobalt", 6);
    window.__settingsMock?.controls()?.open("tags");
  });
  await page.getByRole("button", { name: "Rename “cobalt”", exact: true }).click();
  await page.getByRole("textbox", { name: "Rename “cobalt”", exact: true }).fill("navy");
  expect(await leave(page)).toEqual([]);
  const names = await page.evaluate(async () =>
    (await window.__settingsMock?.tags())?.map((t) => t.name),
  );
  expect(names).toEqual(["navy"]);
});

test.describe("while the pages of links are visited, which nobody typed", () => {
  // Every visit here waits until it is let through or stopped, so a wait for one ends in its name.
  const visits = (page: Page) =>
    page.evaluate(() => ({
      asked: window.__visits?.asked.length,
      waiting: window.__visits?.waiting(),
    }));
  const link = (page: Page) =>
    page.locator(".sq-grid").getByRole("option", { name: /^ondel\.example/ });

  test("many: they are stopped, and no other page is visited", async ({ page }) => {
    await openStory(page, "app-get-picture--held");
    await link(page).click();
    await page.keyboard.press("Meta+a");
    await link(page).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Get 14 Pictures" }).click();
    await expect.poll(() => visits(page)).toEqual({ asked: 4, waiting: 4 });
    expect(await leave(page)).toEqual([]);
    expect(await visits(page)).toEqual({ asked: 4, waiting: 0 });
  });

  test("one, with a note half written: the note is saved", async ({ page }) => {
    await openStory(page, "app-get-picture--held");
    await link(page).dblclick();
    await page.getByRole("button", { name: "Get Picture", exact: true }).click();
    await expect.poll(() => visits(page)).toEqual({ asked: 1, waiting: 1 });
    await page.getByRole("button", { name: "Add a Note" }).click();
    await page.getByRole("textbox", { name: "Note" }).fill("Half a thought");
    expect(await leave(page)).toEqual([]);
    expect(await visits(page)).toEqual({ asked: 1, waiting: 0 });
    await expect(page.getByText("Half a thought")).toBeVisible();
  });
});
