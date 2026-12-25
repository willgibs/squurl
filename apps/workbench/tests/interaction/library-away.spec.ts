import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The library's disk goes and comes: the window has only the page's own words and nothing that
// needs a library, it begins anew with the library that opens, and there is a way back to the one
// that was missing.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

/** How a library is named; a name inside a sentence cannot turn its letters around. */
const named = (name: string, disk: string) => new RegExp(`“\u2068${name}\u2069” on ${disk}`);
const T7 = "\u2068T7\u2069";
const heading = (page: Page, name: string) => page.getByRole("heading", { name });
const place = (page: Page, run: "connect" | "disconnect") =>
  page.evaluate((what) => window.__away?.library.service.place[what]("T7"), run);

test("nothing that needs a library is there, and Settings opens", async ({ page }) => {
  await openStory(page, "app-library-away--disk-away");
  await expect(heading(page, "Your library is on")).toBeVisible();
  await expect(page.locator(".sq-shell-toolbar-wrap")).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "could not be opened" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hide Sidebar" })).toBeVisible();
  await page.keyboard.press("Meta+,");
  await expect(heading(page, "General")).toBeVisible();
  // Where it is, and nothing to show of it in Finder.
  await expect(page.getByText("/Volumes/T7/Pictures/Main.squurllibrary").first()).toBeAttached();
  await expect(page.getByRole("button", { name: "Show in Finder" })).toHaveCount(0);
});

test("the disk goes under an open library, and brings it back by itself", async ({ page }) => {
  await openStory(page, "app-library-away--open");
  await expect(page.locator(".sq-grid [data-idx]").first()).toBeVisible();
  await place(page, "disconnect");
  await expect(heading(page, "Your library is on")).toBeVisible();
  await expect(page.locator(".sq-grid [data-idx]")).toHaveCount(0);
  await place(page, "connect");
  await expect(page.locator(".sq-grid [data-idx]").first()).toBeVisible();
  await expect(page.locator(".sq-shell-toolbar-wrap")).toHaveCount(1);
});

test("one that turns out to be damaged closes in the same window, which offers its copy", async ({
  page,
}) => {
  await openStory(page, "app-library-away--open");
  await expect(page.locator(".sq-grid [data-idx]").first()).toBeVisible();
  const sentence =
    "Part of your library is damaged, so Squurl keeps it closed. Your files are still in its folder.";
  await page.evaluate((said) => window.__away?.library.service.place.fail(said), sentence);
  const alert = page.getByRole("alert").filter({ hasText: "The library was closed" });
  await expect(alert.getByText(sentence, { exact: true })).toBeVisible();
  await expect(alert.getByRole("button", { name: /^Open the Copy from / })).toBeVisible();
  await expect(page.locator(".sq-grid [data-idx]")).toHaveCount(0);
  // One that is chosen there and is damaged too was never open.
  await page.evaluate(() => {
    if (!window.__away) return;
    const { libraries, damaged } = window.__away.library.service.place;
    window.__away.chosen = "/Volumes/T7/Other.squurllibrary";
    libraries.add(window.__away.chosen);
    damaged.add(window.__away.chosen);
  });
  await page.getByRole("button", { name: "Choose Library…" }).click();
  await expect(heading(page, "The library could not be opened")).toBeVisible();
  await page.getByRole("button", { name: "Go Back" }).click();
  await expect(alert).toBeVisible();
});

test("the same library comes back: the view, the words and the place in it are as they were", async ({
  page,
}) => {
  await openStory(page, "app-library-away--open");
  await page
    .getByRole("link", { name: /^Posters/ })
    .first()
    .click();
  const grid = () =>
    page.evaluate(() => {
      const c = window.__squurlShell?.grid?.controller;
      return { top: c?.scrollTop ?? -1, total: c?.total ?? 0 };
    });
  await expect.poll(async () => (await grid()).total).toBeGreaterThan(0);
  const inPosters = (await grid()).total;
  await page.evaluate(() => window.__squurlShell?.grid?.controller.scrollBy(240));
  const before = await grid();
  expect(before.top).toBeGreaterThan(0);
  await place(page, "disconnect");
  await expect(heading(page, "Your library is on")).toBeVisible();
  await place(page, "connect");
  await expect.poll(grid).toEqual(before);
  expect((await grid()).total).toBe(inPosters);
  await expect(page.getByRole("heading", { name: "Posters" })).toBeVisible();
});

test("choosing a library: a cancel changes nothing, a wrong one says why", async ({ page }) => {
  await openStory(page, "app-library-away--not-there");
  const choose = page.getByRole("button", { name: "Choose Library…" });
  await choose.click();
  await expect(heading(page, "Your library is not where it was")).toBeVisible();
  await page.evaluate(() => {
    if (window.__away) window.__away.chosen = "/Volumes/T7/Holiday";
  });
  await choose.click();
  await expect(page.getByRole("alert")).toContainText("library");
  await page.evaluate(() => {
    if (!window.__away) return;
    window.__away.library.service.place.libraries.add("/Volumes/T7/New home/Main.squurllibrary");
    window.__away.chosen = "/Volumes/T7/New home/Main.squurllibrary";
  });
  await choose.click();
  await expect(heading(page, "Your library is not where it was")).toHaveCount(0);
  await expect(page.locator(".sq-shell-toolbar-wrap")).toHaveCount(1);
});

test("one of theirs that is damaged is offered its copy, and there is a way back", async ({
  page,
}) => {
  await openStory(page, "app-library-away--not-there");
  await page.evaluate(() => {
    if (!window.__away) return;
    const path = "/Volumes/T7/New home/Main.squurllibrary";
    const { place } = window.__away.library.service;
    place.libraries.add(path);
    place.damaged.add(path);
    window.__away.chosen = path;
  });
  const choose = page.getByRole("button", { name: "Choose Library…" });
  await choose.click();
  const alert = page.getByRole("alert").filter({ hasText: "could not be opened" });
  await expect(alert).toContainText(/Part of “.?Main.?” is damaged/);
  await expect(alert.getByRole("button")).toHaveText([/^Open the Copy from /, "Go Back"]);
  // Back where it was chosen, with nothing left of the refusal.
  await alert.getByRole("button", { name: "Go Back" }).click();
  await expect(heading(page, "Your library is not where it was")).toBeVisible();
  await expect(page.getByText("damaged")).toHaveCount(0);
  // What the next one is refused for is no word about this one.
  const choice = (path: string) =>
    page.evaluate((at) => {
      if (window.__away) window.__away.chosen = at;
    }, path);
  await choice("/Volumes/T7/Holiday");
  await choose.click();
  await expect(page.locator(".sq-away-refused")).toContainText("library");
  await expect(alert).toHaveCount(0);
  await choice("/Volumes/T7/New home/Main.squurllibrary");
  await choose.click();
  await alert.getByRole("button", { name: /^Open the Copy from / }).click();
  const question = page.getByRole("dialog", { name: "Open this copy?" });
  await expect(question).toContainText("the damaged library is kept");
  await question.getByRole("button", { name: "Open Copy" }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.locator(".sq-shell-toolbar-wrap")).toHaveCount(1);
});

test("a new library is asked about first, and the other is not lost", async ({ page }) => {
  await openStory(page, "app-library-away--disk-away");
  await page.getByRole("button", { name: "New Library…" }).click();
  const question = page.getByRole("dialog", { name: "Make a new library?" });
  await expect(question).toContainText("stays as it is");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  await expect(heading(page, "Your library is on")).toBeVisible();
  await page.getByRole("button", { name: "New Library…" }).click();
  await question.getByRole("button", { name: "Make New Library" }).click();
  await expect(heading(page, "Your library is on")).toHaveCount(0);

  await page.keyboard.press("Meta+,");
  const row = page.locator(".sq-settings-row").filter({ hasText: named("Main", T7) });
  await expect(row).toContainText("It is not there now");
  await expect(row.getByRole("button", { name: "Open" })).toHaveCount(0);
  // Forgetting is asked about, and a cancel forgets nothing.
  await row.getByRole("button", { name: "Forget" }).click();
  const forget = page.getByRole("dialog", { name: named("Main", T7) });
  await expect(forget).toContainText("with everything in it");
  await forget.getByRole("button", { name: "Cancel" }).click();
  await expect(row).toBeVisible();
  await place(page, "connect");
  await row.getByRole("button", { name: "Open" }).click();
  // The window begins anew with it. (The mock has one library's content for all of them.)
  await expect(heading(page, "General")).toHaveCount(0);
  await page.keyboard.press("Meta+,");
  await expect(page.getByText("/Volumes/T7/Pictures/Main.squurllibrary").first()).toBeAttached();
  // It is open again, and in the other one there was nothing to remember it for.
  await expect(row).toHaveCount(0);
});

test("the libraries that were left can be opened while none is open", async ({ page }) => {
  await openStory(page, "app-library-away--others-are-there");
  await expect(heading(page, "Your library is on")).toBeVisible();
  const buttons = page.locator(".sq-away button");
  // First what needs no looking for, then the panel, then a new one. The third is on a disk that is
  // away, and is not offered.
  await expect(buttons).toHaveCount(4);
  await expect(buttons.first()).toHaveText(named("Main", "this Mac"));
  await expect(buttons.nth(2)).toHaveText("Choose Library…");
  await expect(buttons.last()).toHaveText("New Library…");
  // A long name stays in its button.
  for (const button of await buttons.all())
    expect((await button.boundingBox())?.width ?? 999).toBeLessThanOrEqual(380);
  await buttons.first().click();
  await expect(heading(page, "Your library is on")).toHaveCount(0);
  await expect(page.locator(".sq-shell-toolbar-wrap")).toHaveCount(1);
});

test("one that takes a while to open says so, and nothing else is opened meanwhile", async ({
  page,
}) => {
  await openStory(page, "app-library-away--others-are-there");
  await page.evaluate(() => {
    const away = window.__away;
    if (!away) return;
    away.chosen = "/Users/you/Desktop/Large.squurllibrary";
    away.library.service.place.libraries.add(away.chosen);
    away.opens = new Promise((done) => {
      away.opened = done;
    });
  });
  const buttons = page.locator(".sq-away button");
  const choose = page.getByRole("button", { name: "Choose Library…" });
  await choose.click();
  await expect(page.locator(".sq-away-refused")).toHaveText(
    "Opening the library. A very large one takes a moment.",
  );
  for (const one of await buttons.all()) await expect(one).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "New Library…" }).click({ force: true });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => window.__away?.opened?.());
  await expect(page.locator(".sq-away")).toHaveCount(0);
  await expect(page.locator(".sq-grid [data-idx]").first()).toBeVisible();
});

test("so does the window at a start, before anything answers", async ({ page }) => {
  await page.goto("/iframe.html?id=app-library-away--opening&viewMode=story&globals=scheme:light");
  await expect(page.getByRole("status").filter({ hasText: "Opening the library." })).toBeVisible();
  await page.evaluate(() => window.__away?.opened?.());
  await expect(page.locator(".sq-grid [data-idx]").first()).toBeVisible();
  await expect(page.getByText("Opening the library.")).toHaveCount(0);
});

test("nobody has to stay with a library that does not open", async ({ page }) => {
  await openStory(page, "app-library-away--damaged-with-others");
  const alert = page.getByRole("alert").filter({ hasText: "could not be opened" });
  // First what can be done about it, then the others that are there, then any other.
  await expect(alert.getByRole("button")).toHaveText([
    /^Open the Copy from /,
    "Try Again",
    "Show in Finder",
    named("Main", "this Mac"),
    /Everything for the exhibition/,
    "Choose Library…",
  ]);
  const choose = page.getByRole("button", { name: "Choose Library…" });
  await choose.click();
  await expect(alert).toContainText("Part of your library is damaged");
  // A wrong one says why, and one that is damaged too is offered its own copy.
  const choice = (path: string, how: "none" | "damaged" | "whole") =>
    page.evaluate(
      ([at, is]) => {
        const away = window.__away;
        if (!away || !at) return;
        away.chosen = at;
        const { libraries, damaged } = away.library.service.place;
        if (is !== "none") libraries.add(at);
        if (is === "damaged") damaged.add(at);
        else damaged.delete(at);
      },
      [path, how] as const,
    );
  await choice("/Volumes/T7/Holiday", "none");
  await choose.click();
  await expect(page.locator(".sq-away-refused")).toContainText("library");
  await choice("/Volumes/T7/Other.squurllibrary", "damaged");
  await choose.click();
  await expect(alert.getByRole("button")).toHaveText([/^Open the Copy from /, "Go Back"]);
  await alert.getByRole("button", { name: "Go Back" }).click();
  await choice("/Volumes/T7/Other.squurllibrary", "whole");
  await choose.click();
  await expect(alert).toHaveCount(0);
  await expect(page.locator(".sq-grid [data-idx]").first()).toBeVisible();
});

test("Settings: one that is damaged is asked about, and the open one stays until then", async ({
  page,
}) => {
  await openStory(page, "app-library-away--open-with-others");
  await expect(page.locator(".sq-grid [data-idx]").first()).toBeVisible();
  await page.evaluate(() => {
    window.__away?.library.service.place.damaged.add("~/Pictures/Squurl/Main.squurllibrary");
  });
  await page.keyboard.press("Meta+,");
  const row = page
    .locator(".sq-settings-row")
    .filter({ hasText: "Forget…" })
    .filter({ hasText: named("Main", "this Mac") });
  await row.getByRole("button", { name: "Open" }).click();
  const question = page.getByRole("dialog", { name: "Open its copy instead?" });
  // By its name: another one is open, and nothing here means that.
  await expect(question).toContainText(/Part of “.?Main.?” is damaged/);
  await expect(question).toContainText(/will not be in it\. Their files stay in its folder/);
  await expect(question).not.toContainText(/your library|the library/);
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  await expect(heading(page, "General")).toBeVisible();
  await row.getByRole("button", { name: "Open" }).click();
  await question.getByRole("button", { name: "Open Copy" }).click();
  // The window begins anew with it.
  await expect(heading(page, "General")).toHaveCount(0);
  await expect(page.locator(".sq-grid [data-idx]").first()).toBeVisible();
});

test("Settings has a row for each library that was left, and forgets one alone", async ({
  page,
}) => {
  await openStory(page, "app-library-away--open-with-others");
  await expect(page.locator(".sq-grid [data-idx]").first()).toBeVisible();
  await page.keyboard.press("Meta+,");
  const rows = page.locator(".sq-settings-row").filter({ hasText: "Forget…" });
  await expect(rows).toHaveCount(3);
  await rows.nth(1).getByRole("button", { name: "Forget" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Forget", exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveText(named("Main", "this Mac"));
});
