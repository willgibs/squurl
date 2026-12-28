import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

// Runs of screenshots on the mock core: a stack in the Inbox, its inside, taking it apart, and a
// whole run in Sort. What a stack does it does to items: the counts and the core's calls say so.

test.use({ viewport: { width: 1280, height: 800 } });

const open = (page: Page) => openStory(page, "app-runs--playground");
const card = (page: Page, name: string | RegExp) =>
  page.locator(".sq-grid").getByRole("option", { name });
const cards = (page: Page) => page.locator(".sq-grid [role='option']");
const HARBOR = "9 screenshots of Harbor";
const TIDELINE = "2 screenshots of Tideline";
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const rail = (page: Page, name: RegExp) =>
  page.locator(".sq-shell-rail").locator("button, a, [role]").filter({ hasText: name }).first();
const inbox = (page: Page) => rail(page, /^Inbox/);
const selected = (page: Page, count: number) =>
  expect(page.locator(".sq-shell-selection")).toContainText(`${count} selected`);
/** The ids of the grid's cards in their order, those on a stack in theirs. */
const lies = (page: Page) =>
  page.evaluate(() => {
    const rows = window.__squurlShell?.grid?.controller.rows;
    return Array.from({ length: rows?.count ?? 0 }, (_, i) => rows?.idsAt(i).map(String) ?? []);
  });
const idsOf = (page: Page, app: string) =>
  page.evaluate((a) => window.__runsMock?.ids(a).map(String) ?? [], app);
const inInbox = (page: Page) =>
  page.evaluate(
    async () =>
      (await window.__runsMock?.agent.call("items.query", { filter: { scope: "unsorted" } }))
        ?.total,
  );
const said = (page: Page) => page.locator("[data-announcer]");
/** What the screen on the stage says: the stories draw each screenshot as a step of a first run. */
const STEPS = ["Welcome aboard", "What do you make?", "Bring your files", "Invite your team"];
const onStage = (page: Page, step: number) =>
  expect
    .poll(async () => {
      const src = await page.locator(".sq-morph-image").getAttribute("src");
      return STEPS.findIndex((words) => decodeURIComponent(src ?? "").includes(words));
    })
    .toBe(step);

test("each run is one card, and the Inbox counts the items", async ({ page }) => {
  await open(page);
  await expect(cards(page)).toHaveCount(10);
  await expect(card(page, HARBOR)).toBeVisible();
  await expect(card(page, "4 screenshots")).toBeVisible();
  await expect(inbox(page)).toContainText("88");
  expect((await lies(page)).flat()).toHaveLength(88);
  // One edge for two, two edges from three on, none for one by itself.
  await expect(card(page, HARBOR).locator(".sq-grid-pages")).toHaveAttribute("data-edges", "2");
  await expect(card(page, TIDELINE).locator(".sq-grid-pages")).toHaveAttribute("data-edges", "1");
  await expect(page.locator(".sq-grid-pages")).toHaveCount(6);
});

test("opened it shows its pictures in the order they were taken, and goes back", async ({
  page,
}) => {
  // A day is called by its name while it is within the week.
  await page.clock.setFixedTime("2026-12-25T15:00:00Z");
  await open(page);
  const [harbor = []] = await lies(page);
  await card(page, HARBOR).dblclick();
  await expect(heading(page)).toHaveText("Inbox / Harbor");
  await expect(page.locator(".sq-shell-head-facts")).toContainText("9 screenshots · Tuesday");
  await expect(cards(page)).toHaveCount(9);
  expect((await lies(page)).flat()).toEqual(harbor);
  const taken = await page.evaluate(
    (ids) => ids.map((id) => window.__runsMock?.library.tables.item.get(id as never)?.capturedAt),
    harbor,
  );
  expect(taken).toEqual([...taken].sort((a, b) => Number(a) - Number(b)));

  await page.keyboard.press("Escape");
  await expect(cards(page)).toHaveCount(10);
  await expect(page.locator(".sq-shell-head")).toHaveCount(0);

  await card(page, HARBOR).dblclick();
  await heading(page).getByRole("button", { name: "Inbox" }).click();
  await expect(cards(page)).toHaveCount(10);

  await card(page, HARBOR).dblclick();
  await expect(cards(page)).toHaveCount(9);
  await inbox(page).click();
  await expect(cards(page)).toHaveCount(10);
});

test("the keyboard goes in with Return and out with Escape, to the same card", async ({ page }) => {
  await open(page);
  await card(page, TIDELINE).click();
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("Inbox / Tideline");
  await expect(cards(page)).toHaveCount(2);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(cards(page)).toHaveCount(10);
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("Inbox / Tideline");
});

test("a press selects all of it, and what is done is done to all, in one undo", async ({
  page,
}) => {
  await open(page);
  await card(page, HARBOR).click();
  await selected(page, 9);
  await card(page, TIDELINE).click({ modifiers: ["Meta"] });
  await selected(page, 11);
  await card(page, HARBOR).click({ modifiers: ["Meta"] });
  await selected(page, 2);
  await card(page, HARBOR).click();
  await page.keyboard.press("Backspace");
  await expect(cards(page)).toHaveCount(9);
  expect(await inInbox(page)).toBe(79);
  await page.locator(FRONT_TOAST).getByRole("button", { name: /Undo/ }).click();
  await expect(card(page, HARBOR)).toBeVisible();
  await expect(cards(page)).toHaveCount(10);
  expect(await inInbox(page)).toBe(88);
});

test("one press takes it apart, from its head and from its menu, until the person leaves", async ({
  page,
}) => {
  await open(page);
  await card(page, HARBOR).dblclick();
  await page.getByRole("button", { name: "Take Apart" }).click();
  await expect(page.locator(".sq-shell-head")).toHaveCount(0);
  await expect(card(page, HARBOR)).toHaveCount(0);
  await expect.poll(async () => (await lies(page)).length).toBe(18);
  await expect(card(page, TIDELINE)).toHaveCount(1);

  await card(page, TIDELINE).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Take Apart" }).click();
  await expect(card(page, TIDELINE)).toHaveCount(0);
  await expect.poll(async () => (await lies(page)).length).toBe(19);
  // Nothing was changed: only this window shows them apart.
  expect(await inInbox(page)).toBe(88);
  expect(await page.evaluate(() => window.__runsMock?.calls.filter((c) => /undo/.test(c)))).toEqual(
    [],
  );

  await rail(page, /^All/).click();
  await expect(cards(page).first()).toBeVisible();
  await inbox(page).click();
  await expect(card(page, HARBOR)).toBeVisible();
  await expect(card(page, TIDELINE)).toBeVisible();
});

test("filing all of an opened run ends it", async ({ page }) => {
  await open(page);
  await card(page, HARBOR).dblclick();
  await expect(cards(page)).toHaveCount(9);
  await page.keyboard.press("Meta+a");
  await selected(page, 9);
  await page.keyboard.press("Backspace");
  await expect(page.locator(".sq-shell-head")).toHaveCount(0);
  await expect(cards(page)).toHaveCount(9);
  await expect(card(page, HARBOR)).toHaveCount(0);
});

test("what another client files leaves its stack, and a run of one is a card by itself", async ({
  page,
}) => {
  await open(page);
  const [harbor = []] = await lies(page);
  const file = (ids: string[]) =>
    page.evaluate(async (itemIds) => {
      const mock = window.__runsMock;
      const { collections } = (await mock?.agent.call("collections.list", {})) ?? {};
      const [to] = collections ?? [];
      if (to) await mock?.agent.call("collections.addItems", { id: to.id, itemIds } as never);
    }, ids);
  await file(harbor.slice(0, 2));
  await expect(card(page, "7 screenshots of Harbor")).toBeVisible();
  await file(harbor.slice(2, 8));
  await expect(page.locator(".sq-grid-pages")).toHaveCount(5);
  await expect(cards(page)).toHaveCount(10);
});

test("only the Inbox has stacks: All and a search show single pictures", async ({ page }) => {
  await open(page);
  await rail(page, /^All/).click();
  await expect.poll(async () => (await lies(page)).length).toBe(88);
  await inbox(page).click();
  await expect(cards(page)).toHaveCount(10);
  await page.keyboard.press("Meta+f");
  await expect(page.locator(".sq-toolbar input, .sq-shell input").first()).toBeFocused();
  await page.keyboard.type("Harbor");
  const found = (await idsOf(page, "Harbor")).sort();
  await expect.poll(async () => (await lies(page)).flat().sort()).toEqual(found);
  // Each by itself.
  expect(await lies(page)).toHaveLength(10);
});

test("the stage steps from picture to picture of an opened run", async ({ page }) => {
  await open(page);
  await card(page, HARBOR).dblclick();
  await expect(cards(page)).toHaveCount(9);
  await cards(page).nth(1).dblclick();
  await onStage(page, 1);
  await page.keyboard.press("ArrowRight");
  await onStage(page, 2);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await onStage(page, 0);
  // Closing the stage is not leaving the run.
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph")).toBeHidden();
  await expect(cards(page)).toHaveCount(9);
});

test("Sort files a run with one key, and one Undo brings it back", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Sort Into Collections" }).click();
  const bar = page.locator(".sq-sort-bar");
  await expect(bar).toContainText("9 screenshots of Harbor");
  await expect(page.locator(".sq-sort-run .sq-sort-card")).toHaveCount(9);
  await expect(said(page)).toContainText("Sort Into Collections. 9 screenshots of Harbor.");
  await onStage(page, 0);
  await page.keyboard.press("1");
  await expect(page.locator(".sq-sort-last-words")).toHaveText("Added 9 to First runs");
  await expect(page.locator(".sq-sort-left")).toHaveText("79 left");
  expect(await inInbox(page)).toBe(79);
  await page.keyboard.press("Meta+z");
  await expect(bar).toContainText("9 screenshots of Harbor");
  await expect(page.locator(".sq-sort-left")).toHaveText("88 left");
  await expect.poll(() => inInbox(page)).toBe(88);
  await page.keyboard.press("Backspace");
  await expect(page.locator(".sq-sort-last-words")).toHaveText("Moved 9 to Trash");
});

test("Sort goes through a run one by one, and the rest is a stack again", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Sort Into Collections" }).click();
  await expect(page.locator(".sq-sort-run .sq-sort-card")).toHaveCount(9);
  await onStage(page, 0);
  await page.keyboard.press("o");
  await expect(page.locator(".sq-sort-run")).toHaveCount(0);
  await expect(page.locator(".sq-sort-bar")).not.toContainText("One by One");
  await expect(said(page)).toContainText("One by One.");
  for (const step of [0, 1, 2]) {
    await onStage(page, step);
    await page.keyboard.press("2");
  }
  await onStage(page, 3);
  await expect(page.locator(".sq-sort-left")).toHaveText("85 left");
  // Undo is of the last one alone.
  await page.keyboard.press("Meta+z");
  await onStage(page, 2);
  await expect(page.locator(".sq-sort-left")).toHaveText("86 left");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(card(page, "7 screenshots of Harbor")).toBeVisible();
});

test("Sort goes one by one through what the Inbox shows apart", async ({ page }) => {
  await open(page);
  await card(page, HARBOR).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Take Apart" }).click();
  await expect(card(page, HARBOR)).toHaveCount(0);
  await page.getByRole("button", { name: "Sort Into Collections" }).click();
  await expect(page.locator(".sq-sort-bar-glass")).toBeVisible();
  await expect(page.locator(".sq-sort-bar")).not.toContainText("screenshots");
});
