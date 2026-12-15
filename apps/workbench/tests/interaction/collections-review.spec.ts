import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Review of the Collections mode: nothing is lost without the person hearing of it, other
// clients' changes survive an open field, names are untrusted, the consent panel wins, and a
// big board loads covers for what is on screen only. Waits are on state, never on time.

const board = (page: Page) => page.getByRole("list", { name: "Collections" });
const card = (page: Page, name: string) =>
  board(page).getByRole("link", { name: new RegExp(`^${name},`) });
const rail = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Collections" }).getByRole("link", { name, exact: true });

async function core(
  page: Page,
): Promise<{ name: string; parentId?: string | undefined; itemCount: number }[]> {
  return page.evaluate(
    async () =>
      (await window.__collectionsMock?.client.call("collections.list"))?.collections ?? [],
  );
}
const countOf = async (page: Page, name: string) =>
  (await core(page)).find((c) => c.name === name)?.itemCount ?? -1;

async function agentRename(page: Page, from: string, to: string): Promise<void> {
  await page.evaluate(
    async ([a, b]) => {
      const m = window.__collectionsMock;
      const list = (await m?.client.call("collections.list"))?.collections ?? [];
      const c = list.find((x) => x.name === a);
      if (c) await m?.agent.call("collections.update", { id: c.id, name: b as string });
    },
    [from, to],
  );
}

async function toCollections(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(board(page)).toBeVisible();
  await expect(page.locator(".sq-collections")).not.toHaveAttribute("data-settling");
}

async function open(page: Page, story = "playground"): Promise<void> {
  await openStory(page, `app-collections--${story}`);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
}

test("deleting a parent says its child goes too, and Undo brings both back", async ({ page }) => {
  await open(page);
  await toCollections(page);
  const motion = await countOf(page, "Motion");
  await card(page, "Typography").focus();
  await page.keyboard.press("Delete");
  await expect(
    page.getByText("Deleted the collection Typography and Motion inside it"),
  ).toBeVisible();
  await expect(card(page, "Typography")).toHaveCount(0);
  await expect(card(page, "Motion")).toHaveCount(0);
  // Focus lands on a card that survived, never on the child that went with its parent.
  await expect(card(page, "Interiors")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(card(page, "Motion")).toBeVisible();
  await expect.poll(() => countOf(page, "Motion")).toBe(motion);
  const list = await core(page);
  const parent = list.find((c) => c.name === "Motion")?.parentId;
  expect(list.find((c) => c.name === "Typography")).toBeTruthy();
  expect(parent).toBeTruthy();
});

test("moving a parent takes its child along at once; menu moves step over families", async ({
  page,
}) => {
  await open(page);
  await toCollections(page);
  const names = () => board(page).locator(".sq-collection-title").allTextContents();
  expect((await names()).slice(0, 3)).toEqual(["Typography", "Motion", "Interiors"]);
  await card(page, "Typography").focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect
    .poll(async () => (await names()).slice(0, 3))
    .toEqual(["Interiors", "Typography", "Motion"]);
  await expect(page.getByText("Moved Typography")).toBeVisible();
  // Interiors one place later passes the whole family, not into it.
  await card(page, "Interiors").focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect
    .poll(async () => (await names()).slice(0, 3))
    .toEqual(["Typography", "Motion", "Interiors"]);
});

test("an untouched rename field keeps another client's new name", async ({ page }) => {
  await open(page);
  await toCollections(page);
  await card(page, "Posters").focus();
  await page.keyboard.press("F2");
  const field = page.getByRole("textbox", { name: "Rename Posters" });
  await expect(field).toBeFocused();
  await agentRename(page, "Posters", "Agent posters");
  await expect(card(page, "Agent posters")).toBeAttached();
  // The field stays open (now named for the new name) with the text it opened with.
  const still = page.getByRole("textbox", { name: "Rename Agent posters" });
  await expect(still).toBeFocused();
  await expect(still).toHaveValue("Posters");
  await still.press("Enter");
  await expect(card(page, "Agent posters")).toBeFocused();
  expect((await core(page)).some((c) => c.name === "Agent posters")).toBe(true);
  await expect(page.getByText(/^Renamed/)).toHaveCount(0);
});

test("blank and space-only names change nothing; a long name stays inside its card", async ({
  page,
}) => {
  await open(page);
  await toCollections(page);
  await card(page, "Swiss").focus();
  for (const text of ["", "    "]) {
    await page.keyboard.press("F2");
    await page.getByRole("textbox", { name: "Rename Swiss" }).fill(text);
    await page.keyboard.press("Enter");
    await expect(card(page, "Swiss")).toBeFocused();
  }
  await expect(page.getByText(/^Renamed|^Could not/)).toHaveCount(0);
  const long = "W".repeat(200);
  const before = await card(page, "Swiss").locator("xpath=..").boundingBox();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Rename Swiss" }).fill(long);
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Renamed Swiss to W+…$/)).toBeVisible();
  const li = card(page, long).locator("xpath=..");
  expect(await li.boundingBox()).toEqual(before);
  const fits = await li.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const title = el.querySelector(".sq-collection-title") as HTMLElement;
    const count = el.querySelector(".sq-collection-count") as HTMLElement;
    const t = title.getBoundingClientRect();
    const c = count.getBoundingClientRect();
    return t.right <= c.left && c.right <= box.right + 0.5 && title.scrollWidth > title.clientWidth;
  });
  expect(fits).toBe(true);
  await expect(rail(page, long)).toBeVisible();
  const railFits = await rail(page, long).evaluate(
    (el) =>
      el.getBoundingClientRect().right <=
      (el.closest("nav")?.getBoundingClientRect().right ?? 0) + 0.5,
  );
  expect(railFits).toBe(true);
});

test("a hostile name from an agent shows as plain, cleaned text", async ({ page }) => {
  await open(page);
  await toCollections(page);
  // A right-to-left override, a zero-width space, a line break and markup.
  await agentRename(page, "Swiss", "Sw\u202Eiss\u200B\n<img src=x onerror=alert(1)>");
  const shown = "Swiss <img src=x onerror=alert(1)>";
  await expect(board(page).locator(".sq-collection-title", { hasText: "Swiss" })).toHaveText(shown);
  // The agent changed it, so its row also carries the collection mark, named after the app.
  const row = page
    .getByRole("navigation", { name: "Collections" })
    .getByRole("link")
    .filter({ has: page.locator(".sq-shell-rail-dot") });
  await expect(row.locator(".sq-shell-rail-name")).toHaveText(shown);
  expect(await page.locator(".sq-collection-title img, nav img").count()).toBe(0);
});

test("dropping saves on the collection they are in changes nothing", async ({ page }) => {
  await open(page);
  // Two saves go into Interiors from the selection bar; then the same two are dropped on it.
  await page.getByRole("option").nth(1).click();
  await page
    .getByRole("option")
    .nth(2)
    .click({ modifiers: ["ControlOrMeta"] });
  const before = await countOf(page, "Interiors");
  const drag = async (from: number, to: string) => {
    const a = await page.getByRole("option").nth(from).boundingBox();
    const b = await rail(page, to).boundingBox();
    if (!a || !b) throw new Error("no boxes");
    await page.mouse.move(a.x + 20, a.y + 20);
    await page.mouse.down();
    await page.mouse.move(a.x + 40, a.y + 30, { steps: 4 });
    await page.mouse.move(b.x + 30, b.y + b.height / 2, { steps: 10 });
    // Wait for the row to show it is the target, so the drop lands on a settled page.
    await expect(rail(page, to)).toHaveAttribute("data-drop-target", "");
    await page.mouse.up();
  };
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Add to collection" })
    .click();
  await page.getByRole("menuitem", { name: "Interiors" }).click();
  await expect(page.getByText("Added 2 items to Interiors")).toBeVisible();
  await expect.poll(() => countOf(page, "Interiors")).toBe(before + 2);
  // Dropped on the collection they are in already: nothing changes, and it says so.
  await drag(2, "Interiors");
  await expect(page.getByText("2 items are already in Interiors")).toBeVisible();
  expect(await countOf(page, "Interiors")).toBe(before + 2);
  // Cmd+Z takes back the add that changed something, not the drop that did not.
  await page.getByRole("option").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => countOf(page, "Interiors")).toBe(before);
});

test("the pairing panel sits above the card menu and blocks Cmd+N", async ({ page }) => {
  await open(page);
  await toCollections(page);
  await card(page, "Swiss").focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu", { name: "Actions for Swiss" })).toBeVisible();
  await page.evaluate(() => window.__collectionsMock?.ask("Claude Desktop"));
  const panel = page.getByRole("alertdialog", { name: /wants to connect$/ });
  await expect(panel).toBeVisible();
  // The card menu closed as the panel came up (menus sit on a higher layer than dialogs).
  await expect(page.getByRole("menu", { name: "Actions for Swiss" })).toHaveCount(0);
  // Whatever else is open, the panel is what the pointer reaches.
  const onTop = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const points = [
      [r.left + 8, r.top + 8],
      [r.left + r.width / 2, r.top + r.height / 2],
      [r.right - 8, r.bottom - 8],
    ];
    return points.every(([x, y]) =>
      el.contains(document.elementFromPoint(x as number, y as number)),
    );
  });
  expect(onTop).toBe(true);
  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByRole("textbox", { name: "New collection name" })).toHaveCount(0);
});

test("the pairing panel sits above the New collection dialog", async ({ page }) => {
  await open(page);
  await page.getByRole("option").nth(0).click();
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Add to collection" })
    .click();
  await page.getByRole("menuitem", { name: "New collection…" }).click();
  const dialog = page.getByRole("dialog", { name: "New collection" });
  await expect(dialog.getByRole("textbox", { name: "Collection name" })).toBeFocused();
  // Cmd+N in the dialog does not open a card behind it.
  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByRole("textbox", { name: "New collection name" })).toHaveCount(0);
  await page.evaluate(() => window.__collectionsMock?.ask("Claude Desktop"));
  const panel = page.getByRole("alertdialog", { name: /wants to connect$/ });
  await expect(panel).toBeVisible();
  const onTop = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(onTop).toBe(true);
});

test("a board of 300 collections loads covers for the cards near the view only", async ({
  page,
}) => {
  await open(page, "many");
  await expect(board(page)).toBeVisible();
  await expect(page.locator(".sq-collections")).not.toHaveAttribute("data-settling");
  const cards = await board(page).locator(".sq-collection").count();
  expect(cards).toBeGreaterThan(300);
  const queries = () => page.evaluate(() => window.__collectionsMock?.coverQueries() ?? -1);
  const first = await queries();
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(60);
  // A change to one collection reloads the covers on screen, not all 306.
  await agentRename(page, "Swiss", "Swiss 2");
  await expect(card(page, "Swiss 2")).toBeAttached();
  const second = await queries();
  expect(second - first).toBeLessThan(60);
  // Scrolling to the end loads the covers there.
  await page.locator(".sq-collections").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect.poll(queries).toBeGreaterThan(second);
  expect(await queries()).toBeLessThan(200);
});

// The page falls behind the core: `collections.list` answers with the old list while the agent adds
// a collection (a held list), and then the page is the only one that has not seen it.
async function fallBehind(page: Page, added: string): Promise<void> {
  await page.evaluate(() => window.__collectionsMock?.holdList());
  const reads = () => page.evaluate(() => window.__collectionsMock?.calls("collections.list") ?? 0);
  const seen = await reads();
  await page.evaluate(async (name) => {
    await window.__collectionsMock?.agent.call("collections.create", { name });
  }, added);
  // The page read the list because of the event, and was answered with the old one.
  await expect.poll(reads).toBeGreaterThan(seen);
  await page.evaluate(() => window.__collectionsMock?.releaseList());
}

test("a move refused because the collections changed leaves the core's order, says so, loses nothing", async ({
  page,
}) => {
  await open(page);
  await toCollections(page);
  const names = () => board(page).locator(".sq-collection-title").allTextContents();
  const before = await names();
  await fallBehind(page, "Fresh arrival");
  // The page has not heard of it: the board is as it was.
  expect(await names()).toEqual(before);
  await card(page, "Typography").focus();
  await expect(card(page, "Typography")).toBeFocused();
  await page.keyboard.press("Alt+ArrowRight");
  // A message appears and names the collection (its wording is not pinned).
  await expect(page.locator(".sq-toast").filter({ hasText: "Typography" })).toBeVisible();
  // The board is read again and is the core's: the new collection shows, nothing moved or lost.
  await expect(card(page, "Fresh arrival")).toBeVisible();
  const inCore = (await core(page)).map((c) => c.name);
  await expect.poll(names).toEqual(inCore);
  expect(inCore).toEqual([...before, "Fresh arrival"]);
});

test("after the core reconnects the page reads the collections again", async ({ page }) => {
  await open(page);
  await toCollections(page);
  await fallBehind(page, "Missed meanwhile");
  await expect(card(page, "Missed meanwhile")).toHaveCount(0);
  await page.evaluate(() => window.__collectionsMock?.library.reconnect());
  await expect(card(page, "Missed meanwhile")).toBeVisible();
});
