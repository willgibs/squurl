// A search somebody keeps (packages/app/src/searches): offered once it has found something, kept with
// one press, named in place, changed where it was made, and undone like everything else.
import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const expect = baseExpect.configure({ timeout: 30_000 });

const open = (page: Page, story: string) => openStory(page, `app-kept-searches--${story}`);
const input = (page: Page) => page.locator(".sq-shell-search .sq-search-input");
const keep = (page: Page) => page.getByRole("button", { name: "Keep", exact: true });
const name = (page: Page) => page.getByRole("textbox", { name: "Name of the search" });
const heading = (page: Page) => page.locator(".sq-shell-head h1");
const rows = (page: Page) =>
  page.getByRole("navigation", { name: "Searches" }).locator(".sq-rail-label");
const row = (page: Page, text: string) =>
  page.getByRole("navigation", { name: "Searches" }).getByRole("link", { name: text, exact: true });
const chips = (page: Page) =>
  page.locator(".sq-search > .sq-shell-search-chip, .sq-search > .sq-shell-kind-chip");
const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller?.total ?? -1);
/** What the core keeps: names, and what each asks for. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    const answer = await window.__keptSearches?.client.call("searches.list", {});
    return (answer?.searches ?? []).map((s) => ({
      name: s.name,
      words: s.words,
      filter: s.filter,
    }));
  });
const names = async (page: Page) => (await kept(page)).map((s) => s.name);
/** Where the cards and the chips stand. */
const places = (page: Page, what: string) =>
  page
    .locator(what)
    .evaluateAll((list) => list.map((e) => Math.round(e.getBoundingClientRect().x)));

test("one press keeps a search: its name stands ready to be written over", async ({ page }) => {
  await open(page, "offered");
  await expect(keep(page)).toBeVisible();
  const chipsAt = await places(page, ".sq-shell-search-chip");
  const cardsAt = await places(page, ".sq-shell-grid [role='option']");
  await page.locator(".sq-shell-grid").evaluate((el) => {
    (el as HTMLElement & { was?: boolean }).was = true;
  });
  await keep(page).click();
  await expect(name(page)).toBeFocused();
  await expect(name(page)).toHaveValue("Teal, this year");
  expect(
    await name(page).evaluate((el: HTMLInputElement) =>
      el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0),
    ),
  ).toBe("Teal, this year");
  await expect(row(page, "Teal, this year")).toHaveAttribute("aria-current", "page");
  await expect(keep(page)).toHaveCount(0);
  // The chips stand still, and the grid is the same one with its cards in their columns.
  expect(await places(page, ".sq-shell-search-chip")).toEqual(chipsAt);
  expect(await places(page, ".sq-shell-grid [role='option']")).toEqual(cardsAt);
  expect(
    await page
      .locator(".sq-shell-grid")
      .evaluate((el) => (el as HTMLElement & { was?: boolean }).was),
  ).toBe(true);
  await page.keyboard.type("Sea glass");
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("Sea glass");
  await expect(rows(page)).toHaveText(["Sea glass"]);
  expect(await names(page)).toEqual(["Sea glass"]);
});

test("Escape keeps the proposed name, and Cmd+Z takes back the name, then the search", async ({
  page,
}) => {
  await open(page, "offered");
  const found = await total(page);
  await keep(page).click();
  await expect(name(page)).toBeFocused();
  await page.keyboard.type("Sea");
  await page.keyboard.press("Escape");
  await expect(heading(page)).toHaveText("Teal, this year");
  await page.getByRole("button", { name: "Actions for Teal, this year" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(name(page)).toBeFocused();
  await page.keyboard.type("Sea glass");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveText(["Sea glass"]);
  await page.keyboard.press("Meta+z");
  await expect(rows(page)).toHaveText(["Teal, this year"]);
  await page.keyboard.press("Meta+z");
  await expect(page.getByRole("navigation", { name: "Searches" })).toHaveCount(0);
  // What is left is the search as it was, and it can be kept again.
  await expect(heading(page)).toHaveCount(0);
  await expect(chips(page)).toHaveCount(2);
  expect(await total(page)).toBe(found);
  await expect(keep(page)).toBeVisible();
  await page.keyboard.press("Meta+Shift+z");
  await expect(rows(page)).toHaveText(["Teal, this year"]);
});

test("in the name's field Cmd+Z undoes the typing and not the search", async ({ page }) => {
  await open(page, "offered");
  await keep(page).click();
  await expect(name(page)).toBeFocused();
  await page.keyboard.type("Sea");
  await page.keyboard.press("Meta+z");
  expect(await names(page)).toEqual(["Teal, this year"]);
  await expect(name(page)).toBeFocused();
});

test("the offer comes with an answer, stays through the next one, and goes with nothing", async ({
  page,
}) => {
  await open(page, "offered");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(keep(page)).toHaveCount(0);
  // Every state of the offer from the first letter on.
  await page.evaluate(() => {
    const seen: boolean[] = [];
    (window as unknown as { offers: boolean[] }).offers = seen;
    const look = () => {
      const on = document.querySelector(".sq-shell-search-keep") !== null;
      if (seen.at(-1) !== on) seen.push(on);
      requestAnimationFrame(look);
    };
    look();
  });
  await input(page).pressSequentially("flower", { delay: 40 });
  await expect(keep(page)).toBeVisible();
  await input(page).pressSequentially(" gard", { delay: 60 });
  await expect.poll(() => total(page)).toBeLessThan(10);
  await expect(keep(page)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { offers: boolean[] }).offers)).toEqual([
    false,
    true,
  ]);
  await input(page).fill("zzzz");
  await expect(keep(page)).toHaveCount(0);
  await page.keyboard.press("Meta+s");
  await expect(
    page.getByText("Nothing fits this search, so there is nothing to keep."),
  ).toBeVisible();
});

test("Cmd+S right after the words keeps the search once it is answered", async ({ page }) => {
  await open(page, "offered");
  await page.getByRole("button", { name: "Clear search" }).click();
  await input(page).fill("flower");
  await page.keyboard.press("Meta+s");
  await expect(name(page)).toHaveValue("Flower");
  expect((await kept(page)).map((s) => s.words)).toEqual(["flower"]);
});

test("Cmd+S does nothing where the library is not in front", async ({ page }) => {
  await open(page, "offered");
  await expect(keep(page)).toBeVisible();
  await page.locator(".sq-shell-grid [role='option']").first().dblclick();
  await expect(page.locator(".sq-morph")).toBeVisible();
  await page.keyboard.press("Meta+s");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph")).toBeHidden();
  await page
    .getByRole("navigation", { name: "Mode" })
    .getByRole("link", { name: "Boards" })
    .click();
  await page.keyboard.press("Meta+s");
  expect(await names(page)).toEqual([]);
});

test("only what comes closest is nothing to keep, and the Inbox has no offer", async ({ page }) => {
  await open(page, "offered");
  await page.getByRole("button", { name: "Clear search" }).click();
  await input(page).fill("flower umbrella chair");
  await expect(page.locator(".sq-shell-view-line")).toBeVisible();
  await expect(keep(page)).toHaveCount(0);
  await page.keyboard.press("Meta+s");
  await expect(page.getByText(/there is nothing to keep/)).toBeVisible();
  await page.getByRole("link", { name: /^Inbox/ }).click();
  await input(page).fill("a");
  await expect.poll(() => total(page)).toBeGreaterThan(-1);
  await expect(keep(page)).toHaveCount(0);
});

test("a search made in a collection has that as a chip", async ({ page }) => {
  await open(page, "offered");
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByRole("link", { name: "Botanical", exact: true }).click();
  await expect(keep(page)).toHaveCount(0);
  await input(page).fill("flower");
  await keep(page).click();
  await expect(name(page)).toHaveValue("Flower in Botanical");
  await page.keyboard.press("Enter");
  await expect(chips(page)).toHaveText(["Botanical"]);
  await expect(input(page)).toHaveValue("flower");
});

test("the same search again opens the one that is kept", async ({ page }) => {
  await open(page, "opened");
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(chips(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue("");
  await input(page).fill("flower ");
  await keep(page).click();
  await expect(row(page, "Flower")).toHaveAttribute("aria-current", "page");
  await expect(name(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(4);
});

test("a kept search brings its chips, and leaves with them", async ({ page }) => {
  await open(page, "opened");
  await expect(chips(page)).toHaveText(["This year", "Teal"]);
  await row(page, "Flower").click();
  await expect(chips(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue("flower");
  await expect(heading(page)).toHaveText("Flower");
  const flower = await total(page);
  await row(page, "Teal, this year").click();
  await expect(heading(page)).toHaveText("Teal, this year");
  await expect.poll(() => total(page)).not.toBe(flower);
  await page.getByRole("link", { name: "Botanical", exact: true }).click();
  await expect(chips(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue("");
});

test("a change is kept, put back, or left behind", async ({ page }) => {
  await open(page, "opened");
  const change = page.getByRole("button", { name: "Keep Change" });
  await expect(change).toHaveCount(0);
  await page.getByRole("button", { name: "Added: This year. Remove" }).click();
  await expect(change).toBeVisible();
  // Left behind: the search is as it was kept.
  await row(page, "Flower").click();
  await row(page, "Teal, this year").click();
  await expect(chips(page)).toHaveText(["This year", "Teal"]);
  await expect(change).toHaveCount(0);
  // Put back.
  await page.getByRole("button", { name: "Added: This year. Remove" }).click();
  await page.getByRole("button", { name: "Put Back" }).click();
  await expect(chips(page)).toHaveText(["This year", "Teal"]);
  // Kept, and undone: the field follows.
  await page.getByRole("button", { name: "Added: This year. Remove" }).click();
  await change.click();
  await expect(change).toHaveCount(0);
  expect((await kept(page))[0]?.filter.addedAfter).toBeUndefined();
  await page.locator(".sq-shell-grid").focus();
  await page.keyboard.press("Meta+z");
  await expect(chips(page)).toHaveText(["This year", "Teal"]);
  await expect(change).toHaveCount(0);
});

test("with nothing left to ask for it is the library", async ({ page }) => {
  await open(page, "opened");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByRole("link", { name: "All", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(heading(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(4);
});

test("deleted while it shows, the search stays and its name goes; Undo brings it back", async ({
  page,
}) => {
  await open(page, "opened");
  await row(page, "Teal, this year").press("ContextMenu");
  await page.getByRole("menuitem", { name: "Delete Search" }).click();
  await expect(rows(page)).toHaveText(["Flower", "Like Folding Armchair", "For the spring card"]);
  await expect(heading(page)).toHaveCount(0);
  await expect(chips(page)).toHaveText(["This year", "Teal"]);
  await expect(keep(page)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveText([
    "Teal, this year",
    "Flower",
    "Like Folding Armchair",
    "For the spring card",
  ]);
});

test("the row's menu moves a search, by pointer and by keys", async ({ page }) => {
  await open(page, "opened");
  await row(page, "Flower").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move Up" }).click();
  await expect(rows(page)).toHaveText([
    "Flower",
    "Teal, this year",
    "Like Folding Armchair",
    "For the spring card",
  ]);
  await expect.poll(() => names(page)).toContain("Flower");
  expect((await names(page))[0]).toBe("Flower");
  await row(page, "For the spring card").press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: "Move Down" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(row(page, "For the spring card")).toBeFocused();
});

test("the sidebar lists five and the one that is open", async ({ page }) => {
  await open(page, "many");
  await expect(rows(page)).toHaveText([
    "Teal, this year",
    "Flower",
    "Like Folding Armchair",
    "For the spring card",
    "Poster art",
    "All Searches",
  ]);
  await open(page, "many-last-open");
  await expect(rows(page)).toHaveText([
    "Teal, this year",
    "Flower",
    "Like Folding Armchair",
    "For the spring card",
    "Poster art",
    "Birds",
    "All Searches",
  ]);
});

test("what is deleted is said, with a way out that keeps the rest", async ({ page }) => {
  await open(page, "deleted-tag");
  await expect(page.getByText("This search asks for a deleted tag")).toBeVisible();
  await expect(chips(page)).toHaveText(["Deleted tag", "Teal"]);
  await page.getByRole("button", { name: "Search Without It" }).click();
  await expect(chips(page)).toHaveText(["Teal"]);
  await expect.poll(() => total(page)).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Keep Change" })).toBeVisible();
});

test("an empty one says that it fills itself, and it does", async ({ page }) => {
  await open(page, "empty");
  await expect(page.getByText("Nothing fits this search yet")).toBeVisible();
  await page.evaluate(async () => {
    const { client } = window.__keptSearches ?? {};
    const [search] = (await client?.call("searches.list", {}))?.searches.slice(-1) ?? [];
    if (search) {
      await client?.call("searches.update", { id: search.id, words: null });
    }
  });
  // Changed from elsewhere while nobody has touched it here: the field follows.
  await expect(input(page)).toHaveValue("");
  await expect.poll(() => total(page)).toBeGreaterThan(0);
  await expect(page.getByText("Nothing fits this search yet")).toHaveCount(0);
});

test("the palette finds a kept search by its name", async ({ page }) => {
  await open(page, "opened");
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("spring");
  await page.getByRole("option", { name: /For the spring card/ }).click();
  await expect(heading(page)).toHaveText("For the spring card");
  await expect(chips(page)).toHaveText(["This year", "Red"]);
});

/** A shelf's name on the Collections page. */
const link = (page: Page, text: string) =>
  page.locator(".sq-collections").getByRole("link", { name: new RegExp(`^${text}`) });
const toTheEnd = (page: Page) =>
  page.locator(".sq-collections").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
/** Where something is once it stands still: the shelves over a shelf take their heights as they are read. */
async function atRest(what: Locator) {
  for (let was = await what.boundingBox(); ; ) {
    await what.page().waitForTimeout(100);
    const now = await what.boundingBox();
    if (now && was?.y === now.y) return now;
    was = now;
  }
}
const shelf = (page: Page, text: string) =>
  page.locator(".sq-collection").filter({ has: page.getByText(text, { exact: true }) });

test("All Searches goes to their shelves, and a shelf to its page and back", async ({ page }) => {
  await open(page, "many");
  await page.getByRole("link", { name: "All Searches" }).click();
  const first = link(page, "Teal, this year");
  await expect(first).toBeInViewport();
  await expect(first).toHaveAttribute("tabindex", "0");
  // Its page stands as the shelf did: the same first picture.
  const picture = await shelf(page, "Teal, this year")
    .locator(".sq-shelf-picture")
    .first()
    .getAttribute("data-item");
  await first.click();
  await expect(heading(page)).toHaveText("Teal, this year");
  await expect(chips(page)).toHaveText(["This year", "Teal"]);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const ctl = window.__squurlShell?.grid?.controller;
        return ctl?.rows.idAt(0);
      }),
    )
    .toBe(picture);
});

test("a shelf is renamed, moved and deleted with the keys the collections have", async ({
  page,
}) => {
  await open(page, "shelves");
  await toTheEnd(page);
  await link(page, "Poster art").focus();
  await page.keyboard.press("F2");
  await page.keyboard.type("On the wall");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toContainText(["On the wall"]);
  // Now the name does not say what it asks for, so the shelf does.
  await expect(shelf(page, "On the wall").locator(".sq-collection-about")).toHaveText("Poster");
  await expect(link(page, "On the wall")).toBeFocused();
  await page.keyboard.press("Alt+ArrowUp");
  await expect
    .poll(() => names(page))
    .toEqual([
      "Teal, this year",
      "For the spring card",
      "On the wall",
      "Like Folding Armchair",
      "Lighthouses",
    ]);
  await expect(link(page, "On the wall")).toBeFocused();
  await page.keyboard.press("Backspace");
  await expect.poll(() => names(page)).toHaveLength(4);
  await expect(link(page, "Like Folding Armchair")).toBeFocused();
  await page.keyboard.press("Meta+z");
  await expect.poll(() => names(page)).toHaveLength(5);
});

test("a shelf is dragged among the searches and never into the collections", async ({ page }) => {
  await open(page, "shelves");
  await toTheEnd(page);
  const from = await atRest(link(page, "Poster art"));
  await page.mouse.move(from.x + 10, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y - 20, { steps: 3 });
  await page.mouse.move(from.x + 10, 90, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await names(page)).indexOf("Poster art")).toBeLessThan(3);
  const order = await page
    .locator(".sq-collections-list")
    .evaluate((ul) => [...ul.querySelectorAll("a[data-collection]")].length);
  expect(order).toBeGreaterThan(0);
});

test("a search for tags takes what is dropped on it, in one undo", async ({ page }) => {
  await open(page, "takes");
  // The rows are below the fold of a low window.
  await row(page, "Poster art").evaluate((el) => el.scrollIntoView({ block: "center" }));
  const card = page.locator(".sq-shell-grid [role='option']").first();
  const at = await card.boundingBox();
  if (!at) throw new Error("no card");
  const over = async (text: string) => {
    const to = await row(page, text).boundingBox();
    if (!to) throw new Error("no row");
    await page.mouse.move(to.x + 90, to.y + 14, { steps: 8 });
  };
  await page.mouse.move(at.x + 40, at.y + 40);
  await page.mouse.down();
  await page.mouse.move(at.x + 20, at.y + 60, { steps: 4 });
  await over("Flower");
  await expect(page.locator(".sq-drag-label")).toHaveText("“Flower” fills itself");
  const lit = await row(page, "Flower").evaluate((el) => getComputedStyle(el).boxShadow);
  expect(lit).toBe("none");
  await over("Poster art");
  await expect(page.locator(".sq-drag-label")).toHaveText("Tag 1 item “poster”");
  await page.mouse.up();
  await expect(page.getByText("Tagged 1 item “poster”")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Tagged 1 item “poster”")).toHaveCount(0);
});

test("a board is made of what a search finds now", async ({ page }) => {
  await open(page, "opened");
  await page.getByRole("button", { name: "Actions for Teal, this year" }).click();
  await page.getByRole("menuitem", { name: "New Board from Search" }).click();
  await expect(page.getByRole("textbox", { name: "Board name" })).toHaveValue("Teal, this year");
});

/** The menu of a row in the sidebar, by its name. */
const railRow = (page: Page, text: string) =>
  page.locator(".sq-shell-rail").getByRole("link", { name: text, exact: true });

test("a kept search is renamed in its row, and nobody is taken there", async ({ page }) => {
  await open(page, "takes");
  await row(page, "Flower").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.keyboard.type("After dark");
  await page.keyboard.press("Enter");
  await expect(row(page, "After dark")).toBeFocused();
  await expect(railRow(page, "All")).toHaveAttribute("aria-current", "page");
  await expect(input(page)).toHaveValue("");
});

test("beside a board the empty field offers the kept searches", async ({ page }) => {
  await open(page, "opened");
  await railRow(page, "Letterforms").click();
  await expect(page.locator(".sq-board-host > .sq-board")).toBeVisible();
  await page.keyboard.press("Meta+f");
  const panel = page.getByRole("complementary", { name: "Library" });
  const field = panel.locator(".sq-shell-search .sq-search-input");
  await expect(field).toBeFocused();
  await field.press("ArrowDown");
  const list = panel.getByRole("listbox", { name: "Suggestions" });
  await expect(list.getByRole("option", { name: "Flower", exact: true })).toBeVisible();
  await list.getByRole("option", { name: "Teal, this year" }).click();
  await expect(panel.locator(".sq-search > .sq-shell-search-chip")).toHaveText([
    "This year",
    "Teal",
  ]);
  // The board stays, and the library behind it is as it was.
  await expect(page.locator(".sq-board-host > .sq-board")).toBeVisible();
});

/** The file a row's mark shows, or null for the lens. */
const sign = (page: Page, text: string) =>
  row(page, text)
    .locator(".sq-search-mark")
    .evaluate((el) => el.querySelector("img")?.src.split("/").at(-1) ?? null);

test("a search is known by one picture: as it is kept, beside others, and later", async ({
  page,
}) => {
  await open(page, "offered");
  await keep(page).click();
  await page.keyboard.press("Enter");
  await expect(row(page, "Teal, this year").locator(".sq-search-mark img")).toHaveCount(1);
  const chosen = await sign(page, "Teal, this year");
  // Another order, a change left behind and its shelf leave it as it is.
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(page.locator(".sq-collections-list")).toBeVisible();
  await toTheEnd(page);
  await expect(shelf(page, "Teal, this year").locator(".sq-shelf-picture").first()).toBeAttached();
  expect(await sign(page, "Teal, this year")).toBe(chosen);
  // Kept long ago, opened now, and with a change that is not kept.
  await open(page, "opened");
  await expect(row(page, "Teal, this year").locator(".sq-search-mark img")).toHaveCount(1);
  expect(await sign(page, "Teal, this year")).toBe(chosen);
  await open(page, "changed");
  await expect(row(page, "Teal, this year").locator(".sq-search-mark img")).toHaveCount(1);
  expect(await sign(page, "Teal, this year")).toBe(chosen);
});

test("a lens gives way to the first picture and no row moves", async ({ page }) => {
  await open(page, "empty");
  await expect(page.getByText("Nothing fits this search yet")).toBeVisible();
  expect(await sign(page, "Magenta lighthouses")).toBeNull();
  // The names, the marks and the rows after it, to a hundredth of a pixel.
  const places = () =>
    page.locator(".sq-shell-rail .sq-rail-row, .sq-shell-rail .sq-rail-label").evaluateAll((all) =>
      all.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height].map((n) => Math.round(n * 100) / 100);
      }),
    );
  const middle = () =>
    row(page, "Magenta lighthouses")
      .locator(".sq-search-mark")
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      });
  const [before, center] = [await places(), await middle()];
  await page.evaluate(async () => {
    const { client } = window.__keptSearches ?? {};
    const [search] = (await client?.call("searches.list", {}))?.searches.slice(-1) ?? [];
    if (search) await client?.call("searches.update", { id: search.id, words: null });
  });
  await expect(row(page, "Magenta lighthouses").locator(".sq-search-mark img")).toHaveCount(1);
  expect(await places()).toEqual(before);
  expect(await middle()).toEqual(center);
});

test("a window with twenty kept searches opens without running one of them", async ({ page }) => {
  /** The commands sent until the window has been still for a while, and how many of each. */
  const atLaunch = async (story: string) => {
    await open(page, story);
    await expect(page.locator(".sq-shell-grid [role='option']").first()).toBeVisible();
    const count = () => page.evaluate(() => window.__keptSearches?.sent.length ?? 0);
    let [was, now] = [-1, await count()];
    while (was !== now) {
      await page.waitForTimeout(1500);
      [was, now] = [now, await count()];
    }
    const sent = await page.evaluate(() => window.__keptSearches?.sent ?? []);
    const counts: Record<string, number> = {};
    for (const command of sent) counts[command] = (counts[command] ?? 0) + 1;
    return counts;
  };
  const none = await atLaunch("none-kept");
  const twenty = await atLaunch("twenty-kept");
  await expect(row(page, "Flower").locator(".sq-search-mark img")).toHaveCount(1);
  // One read more, for the pictures they are known by.
  expect(twenty).toEqual({ ...none, "items.get": (none["items.get"] ?? 0) + 1 });
});

test("one from a newer Squurl finds nothing, says why, and is never written over", async ({
  page,
}) => {
  await open(page, "newer");
  await expect(page.getByText("This search needs a newer Squurl")).toBeVisible();
  await expect(chips(page)).toHaveText(["Teal"]);
  await expect(input(page)).toHaveValue("vase");
  // Of what it asks for these can be read, and would find some.
  expect(await total(page)).toBe(0);
  const before = await kept(page);
  await page.keyboard.press("Meta+s");
  await expect(page.getByText("“Teal, wide” is kept as it is.")).toBeVisible();

  // Another chip makes it a search of the library, which can be kept beside it.
  await page.getByRole("button", { name: "Search Without It" }).click();
  await expect(railRow(page, "All")).toHaveAttribute("aria-current", "page");
  await expect(chips(page)).toHaveText(["Teal"]);
  await expect.poll(() => total(page)).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Keep Change" })).toHaveCount(0);
  await keep(page).click();
  await expect(name(page)).toHaveValue("Teal vase");
  await page.keyboard.press("Enter");
  expect((await kept(page)).slice(0, -1)).toEqual(before);

  // Changed on its own page it is left behind as it was.
  await row(page, "Teal, wide").evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByText("This search needs a newer Squurl")).toBeVisible();
  await expect(row(page, "Teal, wide")).toHaveAttribute("aria-current", "page");
  await expect(input(page)).toHaveValue("vase");
  await page.getByRole("button", { name: "Color: Teal. Remove", exact: true }).click();
  await expect(railRow(page, "All")).toHaveAttribute("aria-current", "page");
  await expect(heading(page)).toHaveCount(0);
  expect((await kept(page)).slice(0, -1)).toEqual(before);

  // Its shelf says the same.
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(page.locator(".sq-collections-list")).toBeVisible();
  await toTheEnd(page);
  await expect(shelf(page, "Teal, wide")).toContainText("It needs a newer Squurl");

  // Beside a board there is no page to say it on, so it is not offered.
  await railRow(page, "Letterforms").click();
  await page.keyboard.press("Meta+f");
  const panel = page.getByRole("complementary", { name: "Library" });
  await panel.locator(".sq-shell-search .sq-search-input").press("ArrowDown");
  const list = panel.getByRole("listbox", { name: "Suggestions" });
  await expect(list.getByRole("option", { name: "Flower", exact: true })).toBeVisible();
  await expect(list.getByRole("option", { name: "Teal, wide" })).toHaveCount(0);
});

test("Keep takes no chip's place: it is the word, its sign, or only on its key", async ({
  page,
}) => {
  await open(page, "offered");
  await expect(keep(page)).toBeVisible();
  /** How many chips are seen, and what Keep is, once the page is drawn at a width. */
  const at = async (width: number) => {
    await page.setViewportSize({ width, height: 700 });
    return page.evaluate(async (width) => {
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      while (window.innerWidth !== width) await frame();
      // The field hears of its size, measures, and draws what fits.
      for (let i = 0; i < 4; i++) await frame();
      const field = document.querySelector(".sq-shell-toolbar .sq-search");
      const keep = field?.querySelector<HTMLElement>(".sq-shell-search-keep");
      return {
        chips: field?.querySelectorAll(
          ":scope > .sq-tag:not([data-collapsed]):not(.sq-shell-search-chip-collapsed):not(.sq-shell-search-chip-more)",
        ).length,
        as: keep ? (keep.textContent === "Keep" ? "word" : "sign") : "none",
      };
    }, width);
  };
  /** Down to where the sidebar folds and the field has room again. */
  const sweep = async () => {
    const all = new Map<number, Awaited<ReturnType<typeof at>>>();
    for (let width = 1240; width >= 900; width -= 10) all.set(width, await at(width));
    return all;
  };
  const offered = await sweep();
  // The Inbox has the same search in the same field, and nothing there can be kept.
  await page.setViewportSize({ width: 1240, height: 700 });
  await page.locator('.sq-shell-rail a[href="#inbox"]').click();
  await expect(keep(page)).toHaveCount(0);
  const plain = await sweep();
  const chipsOf = (all: typeof plain) => [...all].map(([width, { chips }]) => [width, chips]);
  expect(chipsOf(offered)).toEqual(chipsOf(plain));
  const forms = new Set([...offered.values()].map((o) => o.as));
  expect([...forms]).toContain("word");
  expect([...forms]).toContain("sign");

  // As a sign it has the same name and does the same.
  const width = [...offered].find(([, o]) => o.as === "sign")?.[0] ?? 0;
  await page.setViewportSize({ width, height: 700 });
  await page.locator('.sq-shell-rail a[href="#all"]').click();
  await expect(keep(page).locator("svg")).toBeVisible();
  await keep(page).click();
  await expect(name(page)).toHaveValue("Teal, this year");
});

test("everything seen at once, and a picture gone to from there, leave a kept search as it is", async ({
  page,
}) => {
  const see = page.getByRole("button", { name: "See Everything" });
  const area = page.locator(".sq-shell-grid-area");
  const change = page.getByRole("button", { name: "Keep Change" });
  const ids = () =>
    page.evaluate(() => {
      const { rows } = window.__squurlShell?.grid?.controller ?? {};
      return Array.from({ length: rows?.count ?? 0 }, (_, i) => String(rows?.idAt(i)));
    });
  const goInAndOut = async (asKept: string[]) => {
    await see.click();
    await expect(area).toHaveAttribute("data-wall", "everything");
    await page.keyboard.press("Home");
    await page.keyboard.press("Enter");
    await expect(area).not.toHaveAttribute("data-wall");
    // The grid lies by color for this visit alone: nobody chose that for the search.
    await expect.poll(ids).not.toEqual(asKept);
    expect((await ids()).toSorted()).toEqual(asKept.toSorted());
    await expect(heading(page)).toHaveText("Teal, this year");
    await expect(change).toHaveCount(0);
    // Gone to again, it is in the order it was kept in.
    await row(page, "Teal, this year").click();
    await expect.poll(ids).toEqual(asKept);
    await expect(change).toHaveCount(0);
  };
  await open(page, "opened");
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(see).toBeVisible();
  // The button stands on its page as it does on the library's, where the search was made.
  await row(page, "Teal, this year").click();
  await expect(see).toBeVisible();
  await expect.poll(() => total(page)).toBe(12);
  await goInAndOut(await ids());

  // The same with an order that was kept with it.
  await page.getByRole("button", { name: "View" }).click();
  await page.getByRole("menuitemradio", { name: "Newest First" }).click();
  await page.keyboard.press("Escape");
  await change.click();
  await expect(change).toHaveCount(0);
  await goInAndOut(await ids());
});
