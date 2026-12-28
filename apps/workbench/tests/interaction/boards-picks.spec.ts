import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// While a board is presented a key picks what fills the window. At the end the picks stand together,
// and one press makes a board of them.

test.use({ viewport: { width: 1280, height: 800 } });

const surface = (page: Page) => page.locator(".sq-board-host > .sq-board");
const sheet = (page: Page) => page.getByRole("dialog", { name: /^Presenting / });
const said = (page: Page) => sheet(page).getByRole("status");
const bar = (page: Page) => sheet(page).getByRole("group", { name: "Presenting" });
const together = (page: Page) => sheet(page).getByRole("group", { name: "Picks" });
const picks = (page: Page) => together(page).getByRole("button");
const sign = (page: Page) => sheet(page).locator(".sq-board-show-sign");

async function present(page: Page, story = "present"): Promise<void> {
  await openStory(page, `app-boards--${story}`);
  await expect(surface(page)).toBeFocused();
  await expect(surface(page)).not.toHaveAttribute("data-moving");
  await page.keyboard.press("Alt+Meta+KeyP");
  await expect(sheet(page)).toBeFocused();
  await landed(page);
}
const landed = (page: Page) => expect(surface(page)).not.toHaveAttribute("data-moving");
/** Every board, with what is on it, and what has been asked of the core to change. */
const boards = (page: Page) =>
  page.evaluate(async () => {
    const m = window.__boards;
    if (!m) throw new Error("no boards");
    const { boards } = await m.client.call("boards.list", {});
    return Promise.all(
      boards.map(async ({ id, name }) => {
        const { nodes } = await m.client.call("boards.get", { id });
        return { name, nodes: nodes.map((n) => ({ ...n, id: "" })) };
      }),
    );
  });
/** Picks the stops at these places of the show, from the first on. */
async function pickAt(page: Page, places: readonly number[], of: number): Promise<void> {
  for (let at = 1; at <= of; at++) {
    if (places.includes(at)) await page.keyboard.press("p");
    if (at < of) await page.keyboard.press("ArrowRight");
  }
  await expect(said(page)).toContainText(`${of} of ${of}`);
}

test("a key picks what is shown and takes the pick away, a small sign says so and goes", async ({
  page,
}) => {
  await present(page);
  await expect(sign(page)).toHaveCSS("opacity", "0");
  await page.keyboard.press("p");
  await expect(sign(page)).toHaveText("Picked");
  await expect(sign(page)).toHaveCSS("opacity", "1");
  await expect(said(page)).toHaveText("Cover, 1 of 6, picked");
  await expect(sign(page)).toHaveCSS("opacity", "0");
  // Nothing says it is picked but the bar, once that is asked for.
  await expect(bar(page)).toHaveCSS("opacity", "0");
  await page.keyboard.press("p");
  await expect(sign(page)).toHaveText("Not picked");
  await expect(said(page)).toHaveText("Cover, 1 of 6, not picked");
  await page.mouse.move(600, 400);
  await page.mouse.move(620, 410);
  await bar(page).getByRole("button", { name: "Pick", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: "Remove Pick" })).toBeVisible();
  await expect(said(page)).toHaveText("Cover, 1 of 6, picked");
});

test("at the end the picks stand together as they were shown, and a board is made of them", async ({
  page,
}) => {
  await present(page);
  const before = await boards(page);
  await pickAt(page, [1, 3], 6);
  await expect(together(page)).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(said(page)).toHaveText(
    "2 picks. B makes a board of them, the left arrow key goes back.",
  );
  await expect(picks(page)).toHaveCount(2);
  await expect(picks(page).nth(0)).toHaveAccessibleName("Cover");
  await expect(picks(page).nth(1)).toHaveAccessibleName("Vessels");
  for (const one of await picks(page).all()) {
    const b = await one.boundingBox();
    expect(b?.width).toBeGreaterThan(500);
  }
  // Until the press nothing was asked to be kept, and the board is as it was.
  const asked = () =>
    page.evaluate(() =>
      (window.__boards?.sent ?? [])
        .map((s) => s.command)
        .filter((c) => c.startsWith("boards.") && !/^boards\.(list|get)$/.test(c)),
    );
  expect(await asked()).toEqual([]);
  // Further on there is nothing, and back is the last page.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(picks(page)).toHaveCount(2);
  await page.keyboard.press("ArrowLeft");
  await expect(together(page)).toHaveCount(0);
  await expect(said(page)).toHaveText("What comes next, 6 of 6");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("b");
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByText("Made a board of 2 picks.")).toBeVisible();
  expect(await asked()).toEqual(["boards.create", "boards.applyOps"]);
  const after = await boards(page);
  const made = after.find((b) => b.name === "Picks from A");
  expect(made?.nodes.flatMap((n) => n.frame?.title ?? [])).toEqual(["Cover", "Vessels"]);
  const had = (name: string, title: string) => {
    const at = after.find((b) => b.name === name);
    return at?.nodes.filter((n) => n.frame?.title === title).map((n) => [n.w, n.h]);
  };
  expect(had("Picks from A", "Vessels")).toEqual(had("A", "Vessels"));
  expect(after.filter((b) => b.name !== "Picks from A")).toEqual(
    expect.arrayContaining(before.filter((b) => b.name === "A")),
  );
  // One Undo takes all of it back.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(async () => (await boards(page)).map((b) => b.name))
    .not.toContain("Picks from A");
});

test("Escape leads by way of the picks, a press on one shows it again, and without any it ends", async ({
  page,
}) => {
  await present(page);
  await page.keyboard.press("ArrowRight");
  await landed(page);
  await page.keyboard.press("p");
  await page.keyboard.press("ArrowRight");
  await landed(page);
  await page.keyboard.press("Escape");
  await expect(picks(page)).toHaveCount(1);
  // The whole window is its room.
  expect((await picks(page).boundingBox())?.height).toBeGreaterThan(500);
  await picks(page).click();
  await expect(together(page)).toHaveCount(0);
  await expect(said(page)).toHaveText("Water, 2 of 6, picked");
  await landed(page);
  await page.keyboard.press("p");
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect(surface(page)).toBeFocused();
  // Another show begins without the picks of the last.
  await page.keyboard.press("Alt+Meta+KeyP");
  await expect(said(page)).toHaveText("Cover, 1 of 6");
});

test("a step along a long frame is a pick of its own, and on its board a frame of its own", async ({
  page,
}) => {
  await present(page, "present-long");
  const texts: string[] = [];
  for (let i = 0; i < 40; i++) {
    const text = (await said(page).textContent()) ?? "";
    texts.push(text);
    if (/, part 2 of/.test(text)) break;
    await page.keyboard.press("ArrowRight");
  }
  expect(texts.at(-1)).toMatch(/, part 2 of/);
  await landed(page);
  await page.keyboard.press("p");
  await page.keyboard.press("Escape");
  await expect(picks(page)).toHaveAccessibleName(/, part 2$/);
  await page.keyboard.press("b");
  await expect(sheet(page)).toHaveCount(0);
  const made = (await boards(page)).find((b) => b.name === "Picks from A");
  expect(made?.nodes.filter((n) => n.frame)).toHaveLength(1);
  expect(made?.nodes.length).toBeGreaterThan(1);
});
