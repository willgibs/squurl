import { expect, type Page, test } from "@playwright/test";
import { leftForTheMac } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// Settings → Tags (round 16, R16-2 A): every tag with its count, find, order, rename in the row and
// delete with Undo from the toast, in the whole app on the mock core, in WebKit and Chromium; and
// "Manage Tags…" from the Inspector's and the search's lists of tags.

const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);
const q = (name: string) => `“${FSI}${name}${PDI}”`;

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const heading = (page: Page) => settings(page).getByRole("heading", { name: "Tags", level: 1 });
const names = (page: Page) => settings(page).locator(".sq-tags-row .sq-tags-name");
const row = (page: Page, name: string) =>
  settings(page)
    .locator(".sq-tags-row")
    .filter({ has: page.getByText(name, { exact: true }) });
const pencil = (page: Page, name: string) =>
  settings(page).getByRole("button", { name: `Rename “${name}”`, exact: true });
const trash = (page: Page, name: string) =>
  settings(page).getByRole("button", { name: `Delete “${name}”`, exact: true });
const field = (page: Page, name: string) =>
  settings(page).getByRole("textbox", { name: `Rename “${name}”`, exact: true });
const find = (page: Page) => settings(page).getByRole("searchbox", { name: "Find a tag" });
const sent = (page: Page, command: string) =>
  page.evaluate((c) => window.__settingsMock?.sent(c) ?? -1, command);
const tags = (page: Page) => page.evaluate(() => window.__settingsMock?.tags() ?? []);

/** The app with poster on 9 saves, blue on 6 and grid on 3, and Settings open on Tags. */
async function open(page: Page) {
  await openStory(page, "app-settings-in-app--from-general");
  await page.evaluate(async () => {
    const m = window.__settingsMock;
    await m?.untagAll();
    await m?.tag("poster", 9);
    await m?.tag("blue", 6);
    await m?.tag("grid", 3);
  });
  await page.evaluate(() => window.__settingsMock?.controls()?.open("tags"));
  await expect(heading(page)).toBeFocused();
  await expect(names(page)).toHaveText(["poster", "blue", "grid"]);
}

test("the rail lists Tags after Browser; the page counts and orders the tags", async ({ page }) => {
  await open(page);
  const links = settings(page).locator("nav").getByRole("link");
  await expect(links).toHaveText([
    "General",
    "Capture",
    "Browser",
    "Tags",
    "Agents",
    "Activity",
    "About",
  ]);
  await expect(settings(page).getByText("3 tags", { exact: true })).toBeVisible();
  await expect(row(page, "blue")).toContainText("6 items");
  // The order control by keyboard: Most used first, then Name.
  const used = settings(page).getByRole("button", { name: "Most Used" });
  await expect(used).toHaveAttribute("aria-pressed", "true");
  await used.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(settings(page).getByRole("button", { name: "Name", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(names(page)).toHaveText(["blue", "grid", "poster"]);
});

test("finding narrows the list; Cmd+F focuses the field; nothing matches says so", async ({
  page,
}) => {
  await open(page);
  expect(await leftForTheMac(page, "f")).toBe(true);
  await expect(find(page)).not.toBeFocused();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(find(page)).toBeFocused();
  await find(page).fill("R");
  await expect(names(page)).toHaveText(["poster", "grid"]);
  await expect(settings(page).getByText("2 of 3", { exact: true })).toBeVisible();
  await find(page).fill("tyq");
  await expect(settings(page).getByText(`No tag matches ${q("tyq")}.`)).toBeVisible();
  await expect(settings(page).getByText("0 of 3", { exact: true })).toBeVisible();
  // Escape clears the words and leaves Settings open.
  await find(page).press("Escape");
  await expect(find(page)).toHaveValue("");
  await expect(names(page)).toHaveCount(3);
  await expect(heading(page)).toBeVisible();
});

test("rename by the pencil keeps on Return; a change of case alone is a rename", async ({
  page,
}) => {
  await open(page);
  await pencil(page, "blue").click();
  await expect(field(page, "blue")).toBeFocused();
  await expect(field(page, "blue")).toHaveValue("blue");
  await expect(settings(page).getByText("Keep")).toBeVisible();
  await page.keyboard.type("navy");
  await page.keyboard.press("Enter");
  await expect(row(page, "navy")).toContainText("6 items");
  await expect(pencil(page, "navy")).toBeFocused();
  expect(await sent(page, "tags.rename")).toBe(1);
  await pencil(page, "navy").click();
  await field(page, "navy").fill("Navy");
  await field(page, "navy").press("Enter");
  await expect(row(page, "Navy")).toBeVisible();
  expect(await sent(page, "tags.rename")).toBe(2);
});

test("a double click renames; Escape leaves; an unchanged name sends nothing", async ({ page }) => {
  await open(page);
  await row(page, "grid").locator(".sq-tags-name").dblclick();
  await field(page, "grid").fill("lattice");
  await field(page, "grid").press("Escape");
  await expect(heading(page)).toBeVisible();
  await expect(row(page, "grid")).toBeVisible();
  await expect(pencil(page, "grid")).toBeFocused();
  await pencil(page, "grid").click();
  await field(page, "grid").press("Enter");
  await expect(pencil(page, "grid")).toBeFocused();
  expect(await sent(page, "tags.rename")).toBe(0);
});

test("a name in use or an empty name is refused under the field before anything is sent", async ({
  page,
}) => {
  await open(page);
  await pencil(page, "blue").click();
  await field(page, "blue").fill("POSTER");
  await field(page, "blue").press("Enter");
  await expect(settings(page).getByRole("alert")).toHaveText(
    `There is already a tag named ${q("poster")}. Choose another name, or press Escape to keep ${q("blue")}.`,
  );
  await expect(field(page, "blue")).toBeFocused();
  await field(page, "blue").fill("  ");
  await field(page, "blue").press("Enter");
  await expect(settings(page).getByRole("alert")).toHaveText(
    `A tag needs a name. Press Escape to keep ${q("blue")}.`,
  );
  expect(await sent(page, "tags.rename")).toBe(0);
  await field(page, "blue").press("Escape");
  await expect(names(page)).toHaveText(["poster", "blue", "grid"]);
});

test("leaving the field (a click elsewhere, Tab) keeps a new name once", async ({ page }) => {
  await open(page);
  await pencil(page, "blue").click();
  await field(page, "blue").fill("navy");
  await heading(page).click();
  await expect(row(page, "navy")).toContainText("6 items");
  await expect(settings(page).locator(".sq-tags-field")).toHaveCount(0);
  expect(await sent(page, "tags.rename")).toBe(1);
  await pencil(page, "grid").click();
  await field(page, "grid").fill("lattice");
  await page.keyboard.press("Tab");
  await expect(row(page, "lattice")).toContainText("3 items");
  await expect(settings(page).locator(".sq-tags-field")).toHaveCount(0);
  expect(await sent(page, "tags.rename")).toBe(2);
});

test("leaving with an empty, unchanged or in-use name closes the field, sends nothing and leaves no sentence", async ({
  page,
}) => {
  await open(page);
  for (const text of ["  ", "blue", "POSTER"]) {
    await pencil(page, "blue").click();
    await field(page, "blue").fill(text);
    await heading(page).click();
    await expect(settings(page).locator(".sq-tags-field")).toHaveCount(0);
    await expect(settings(page).getByRole("alert")).toHaveCount(0);
    await expect(names(page)).toHaveText(["poster", "blue", "grid"]);
  }
  // The in-use sentence shows while the field has focus, and goes with it.
  await pencil(page, "blue").click();
  await field(page, "blue").fill("grid");
  await field(page, "blue").press("Enter");
  await expect(settings(page).getByRole("alert")).toContainText("There is already a tag named");
  await expect(field(page, "blue")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(settings(page).locator(".sq-tags-field")).toHaveCount(0);
  await expect(settings(page).getByRole("alert")).toHaveCount(0);
  expect(await sent(page, "tags.rename")).toBe(0);
});

test("a held Return in the field sends once", async ({ page }) => {
  await open(page);
  await pencil(page, "blue").click();
  await field(page, "blue").fill("navy");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  // The repeat neither sends again nor presses the pencil that took focus.
  await expect(row(page, "navy")).toBeVisible();
  await expect(pencil(page, "navy")).toBeFocused();
  await expect(settings(page).locator(".sq-tags-field")).toHaveCount(0);
  expect(await sent(page, "tags.rename")).toBe(1);
});

test("after a held Return is let go, the next Return keeps", async ({ page }) => {
  await open(page);
  await pencil(page, "blue").click();
  await field(page, "blue").fill("grid");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(settings(page).getByRole("alert")).toContainText("There is already a tag named");
  await field(page, "blue").fill("navy");
  await page.keyboard.press("Enter");
  await expect(row(page, "navy")).toBeVisible();
  expect(await sent(page, "tags.rename")).toBe(1);
});

test("a name over 100 is cut when the field is left, and focus stays where Tab took it", async ({
  page,
}) => {
  await open(page);
  await pencil(page, "blue").click();
  await field(page, "blue").fill("n".repeat(140));
  await page.keyboard.press("Tab");
  await expect(settings(page).locator(".sq-tags-field")).toHaveCount(0);
  await expect
    .poll(async () => (await tags(page)).some((t) => t.name === "n".repeat(100)))
    .toBe(true);
  expect(await sent(page, "tags.rename")).toBe(1);
  expect(await page.evaluate(() => document.activeElement?.tagName ?? "BODY")).not.toBe("BODY");
});

test("the core's name_taken refusal shows the same sentence; another refusal a notice", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() =>
    window.__settingsMock?.refuse("tags.rename", {
      code: "CONFLICT",
      message: "a tag named teal exists",
      details: { reason: "name_taken" },
    }),
  );
  await pencil(page, "blue").click();
  await field(page, "blue").fill("teal");
  await field(page, "blue").press("Enter");
  await expect(settings(page).getByRole("alert")).toHaveText(
    `There is already a tag named ${q("teal")}. Choose another name, or press Escape to keep ${q("blue")}.`,
  );
  await page.evaluate(() => window.__settingsMock?.fail("tags.rename", true));
  await field(page, "blue").press("Enter");
  await expect(settings(page).getByRole("alert")).toContainText(
    `Could not rename ${q("blue")}: The service did not answer`,
  );
  await expect(field(page, "blue")).toHaveCount(0);
  await settings(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(settings(page).getByRole("alert")).toHaveCount(0);
});

test("delete asks nothing; Undo from the toast puts the tag back on the same saves", async ({
  page,
}) => {
  await open(page);
  const before = (await tags(page)).find((t) => t.name === "blue");
  await trash(page, "blue").focus();
  await expect(page.locator(".sq-tooltip")).toHaveText(`Delete ${q("blue")} · 6 items lose it`);
  await trash(page, "blue").click();
  await expect(names(page)).toHaveText(["poster", "grid"]);
  // Focus goes to the row that took its place.
  await expect(trash(page, "grid")).toBeFocused();
  const toast = page.locator(".sq-toast").filter({ hasText: `Deleted ${q("blue")} from 6 items` });
  await expect(toast).toBeVisible();
  await expect.poll(async () => (await tags(page)).map((t) => t.name)).toEqual(["grid", "poster"]);
  await toast.getByRole("button", { name: "Undo" }).dblclick();
  await expect(names(page)).toHaveText(["poster", "blue", "grid"]);
  await expect(row(page, "blue")).toContainText("6 items");
  expect((await tags(page)).find((t) => t.name === "blue")).toEqual(before);
  expect(await sent(page, "history.undo")).toBe(1);
});

const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);
const tagNames = async (page: Page) => (await tags(page)).map((t) => t.name);

async function closeSettings(page: Page): Promise<void> {
  await heading(page).focus();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
}

async function pressUndo(page: Page): Promise<void> {
  await page.locator(".sq-grid [role='option']").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
}

/** Moves the first save to the Trash, then opens Settings on Tags again: a change before the ones made there. */
async function openAfterTrashing(page: Page): Promise<number> {
  await open(page);
  await closeSettings(page);
  const before = await total(page);
  await page.locator(".sq-grid [role='option']").first().click();
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Move to Trash" })
    .click();
  await expect.poll(() => total(page)).toBe(before - 1);
  await page.evaluate(() => window.__settingsMock?.controls()?.open("tags"));
  await expect(heading(page)).toBeFocused();
  return before;
}

test("Cmd+Z after Settings closes brings a deleted tag back and nothing else, then goes further back", async ({
  page,
}) => {
  const before = await openAfterTrashing(page);
  const blue = (await tags(page)).find((t) => t.name === "blue");
  await trash(page, "blue").click();
  await expect.poll(() => tagNames(page)).not.toContain("blue");
  await closeSettings(page);
  await pressUndo(page);
  await expect.poll(async () => (await tags(page)).find((t) => t.name === "blue")).toEqual(blue);
  expect(await total(page)).toBe(before - 1);
  // Its row is back in Settings too.
  await page.evaluate(() => window.__settingsMock?.controls()?.open("tags"));
  await expect(row(page, "blue")).toBeVisible();
  await closeSettings(page);
  await pressUndo(page);
  await expect.poll(() => total(page)).toBe(before);
});

test("the toast's Undo and then Cmd+Z undo a deleted tag once", async ({ page }) => {
  const before = await openAfterTrashing(page);
  await trash(page, "blue").click();
  await page
    .locator(".sq-toast")
    .filter({ hasText: `Deleted ${q("blue")}` })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(row(page, "blue")).toBeVisible();
  expect(await sent(page, "history.undo")).toBe(1);
  await closeSettings(page);
  // The tag is done with: this one is the trashed save's.
  await pressUndo(page);
  await expect.poll(() => total(page)).toBe(before);
  expect(await sent(page, "history.undo")).toBe(2);
  expect(await tagNames(page)).toContain("blue");
  await pressUndo(page);
  // Guard: with nothing left to undo, nothing is sent; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await sent(page, "history.undo")).toBe(2);
});

test("Cmd+Z after Settings closes takes a rename back, and nothing else", async ({ page }) => {
  const before = await openAfterTrashing(page);
  await pencil(page, "blue").click();
  await field(page, "blue").fill("navy");
  await field(page, "blue").press("Enter");
  await expect(row(page, "navy")).toBeVisible();
  await closeSettings(page);
  await pressUndo(page);
  await expect.poll(() => tagNames(page)).toEqual(["blue", "grid", "poster"]);
  expect(await total(page)).toBe(before - 1);
});

test("an undo that failed can be tried again, by Cmd+Z and from its toast", async ({ page }) => {
  await open(page);
  await trash(page, "blue").click();
  await expect.poll(() => tagNames(page)).not.toContain("blue");
  await page.evaluate(() => window.__settingsMock?.fail("history.undo", true));
  const failed = page.locator(".sq-toast:not([data-ending-style])").filter({
    hasText: "Could not undo: The service did not answer",
  });
  await page
    .locator(".sq-toast")
    .filter({ hasText: `Deleted ${q("blue")}` })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(failed).toBeVisible();
  // Nothing came back, so nothing shows as if it had.
  await expect(names(page)).toHaveText(["poster", "grid"]);
  await failed.getByRole("button", { name: "Try Again" }).click();
  await expect.poll(() => sent(page, "history.undo")).toBe(2);
  await expect(failed).toBeVisible();
  await closeSettings(page);
  await page.evaluate(() => window.__settingsMock?.fail("history.undo", false));
  await pressUndo(page);
  await expect.poll(() => tagNames(page)).toEqual(["blue", "grid", "poster"]);
  await expect(failed).toHaveCount(0);
  expect(await sent(page, "history.undo")).toBe(3);
});

test("an undo the core refuses for good leaves Cmd+Z free for the change before it", async ({
  page,
}) => {
  const before = await openAfterTrashing(page);
  await trash(page, "blue").click();
  await expect.poll(() => tagNames(page)).not.toContain("blue");
  await closeSettings(page);
  // Its record is gone. (What was changed since could still pass: that is tried once more.)
  await page.evaluate(() =>
    window.__settingsMock?.refuse("history.undo", {
      code: "NOT_FOUND",
      message: "no such activity",
    }),
  );
  await pressUndo(page);
  await expect(page.locator(".sq-toast").filter({ hasText: "Could not undo" })).toContainText(
    "The next Undo takes back the change before it.",
  );
  await pressUndo(page);
  await expect.poll(() => total(page)).toBe(before);
});

test("a refused delete brings the row back and shows the notice", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__settingsMock?.fail("tags.delete", true));
  await trash(page, "grid").click();
  await expect(settings(page).getByRole("alert")).toContainText(
    `Could not delete ${q("grid")}: The service did not answer`,
  );
  await expect(names(page)).toHaveText(["poster", "blue", "grid"]);
});

test("the page follows a tag added elsewhere, with no timer", async ({ page }) => {
  await open(page);
  const reads = await sent(page, "tags.list");
  // Guard: the page reads on no timer; only the absence of a read can be checked.
  await page.waitForTimeout(1500);
  expect(await sent(page, "tags.list")).toBe(reads);
  await page.evaluate(() => window.__settingsMock?.tag("amber", 12));
  await expect(names(page)).toHaveText(["amber", "poster", "blue", "grid"]);
  await expect(settings(page).getByText("4 tags", { exact: true })).toBeVisible();
});

test("no tags: one box says where tags come from, with no bar", async ({ page }) => {
  await openStory(page, "app-settings-in-app--from-general");
  await page.evaluate(() => window.__settingsMock?.untagAll());
  await page.evaluate(() => window.__settingsMock?.controls()?.open("tags"));
  await expect(heading(page)).toBeFocused();
  await expect(settings(page).getByText("No tags yet")).toBeVisible();
  await expect(find(page)).toHaveCount(0);
});

test("“Manage tags…” in the Inspector's list opens Settings at Tags", async ({ page }) => {
  await openStory(page, "app-inspector--edit");
  const tagsSection = page.getByRole("complementary", { name: "Inspector" });
  await tagsSection.getByRole("button", { name: "Add a tag" }).click();
  await tagsSection.getByRole("combobox", { name: "Add a tag" }).pressSequentially("pos");
  const list = page.getByRole("listbox", { name: "Tags" });
  await list.getByRole("option", { name: "Manage Tags…" }).click();
  await expect(list).toHaveCount(0);
  await expect(heading(page)).toBeFocused();
  // Closing Settings gives focus back to the Inspector's offer of a tag.
  await page.keyboard.press("Escape");
  await expect(tagsSection.getByRole("button", { name: "Add a tag" })).toBeFocused();
});

test("“Manage tags…” in the search's list of tags opens Settings at Tags", async ({ page }) => {
  await openStory(page, "app-search-chips--empty-first-time");
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  const input = page.locator(".sq-shell-search .sq-search-input");
  await input.fill("tag:ser");
  const manage = page.locator(".sq-shell-suggest").getByRole("option", { name: "Manage Tags…" });
  await expect(manage).toBeVisible();
  // By keyboard: the last row, reached by ArrowUp from the first.
  await input.press("ArrowUp");
  await input.press("Enter");
  await expect(heading(page)).toBeFocused();
  await expect(page.locator(".sq-shell-suggest")).toHaveCount(0);
});
