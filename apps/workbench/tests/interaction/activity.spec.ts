import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// What agents did (R8-6) in the whole app on the mock core (App/Settings in app › Worked): Claude
// Desktop made a collection and filled it in one session, Cursor tagged items in another. The
// mock's history is the truth checked after each undo.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const recent = (page: Page) => settings(page).getByRole("region", { name: "Recent activity" });
const history = (page: Page) => page.evaluate(() => window.__settingsMock?.history());
const undone = async (page: Page) =>
  ((await history(page)) ?? []).filter((a) => a.undone).map((a) => a.command);

async function open(page: Page, story: "worked" | "paired"): Promise<void> {
  await page.clock.install();
  await openStory(page, `app-settings-in-app--${story}`);
  await page.keyboard.press("ControlOrMeta+,");
  await expect(settings(page)).toBeVisible();
}

test("a row's Undo shows on hover and undoes that change once the core confirms", async ({
  page,
}) => {
  await open(page, "worked");
  const row = recent(page)
    .getByRole("listitem")
    .filter({ hasText: "Added 2 items to Picks" })
    .last();
  const undo = row.getByRole("button", { name: "Undo: Added 2 items to Picks" });
  await expect(undo).toHaveCSS("opacity", "0");
  await row.hover();
  await expect(undo).toHaveCSS("opacity", "1");
  await undo.dblclick();
  await expect(row).toContainText("Undone by you");
  expect(await undone(page)).toEqual(["collections.addItems"]);
  // The session stays, with Undo session for what is left.
  await expect(
    recent(page).getByRole("button", { name: "Undo session of Claude Desktop" }),
  ).toBeVisible();
});

test("a row's Undo from the keyboard: it shows while focused, and Return undoes", async ({
  page,
}) => {
  await open(page, "worked");
  const undo = recent(page).getByRole("button", { name: "Undo: Tagged 3 items wayfinding" });
  await undo.focus();
  await expect(undo).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(
    recent(page).getByRole("listitem").filter({ hasText: "Tagged 3 items wayfinding" }).last(),
  ).toContainText("Undone by you");
  expect(await undone(page)).toEqual(["tags.add"]);
});

test("Undo session undoes every change of it; the session stays, marked Undone", async ({
  page,
}) => {
  await open(page, "worked");
  await recent(page).getByRole("button", { name: "Undo session of Claude Desktop" }).click();
  const session = recent(page).getByRole("listitem", { name: "Claude Desktop" });
  await expect(session.getByText("Undone", { exact: true })).toBeVisible();
  await expect(session.getByText("Undone by you")).toHaveCount(2);
  expect((await undone(page)).sort()).toEqual(["collections.addItems", "collections.create"]);
  // Still there after the page is read again.
  await page.keyboard.press("ControlOrMeta+,");
  await page.keyboard.press("ControlOrMeta+,");
  await expect(
    recent(page).getByRole("listitem", { name: "Claude Desktop" }).getByText("Undone", {
      exact: true,
    }),
  ).toBeVisible();
});

test("a refused undo leaves the session as it was, with a notice that stays", async ({ page }) => {
  await open(page, "worked");
  await expect(recent(page).getByRole("listitem", { name: "Claude Desktop" })).toBeVisible();
  await page.evaluate(() => window.__settingsMock?.rename("Picks", "Kept"));
  await recent(page).getByRole("button", { name: "Undo session of Claude Desktop" }).click();
  await expect(settings(page).getByRole("alert")).toHaveText(
    /Could not undo\. Something else changed these items since\./,
  );
  await expect(recent(page).getByText("Undone by you")).toHaveCount(0);
  expect(await undone(page)).toEqual([]);
});

test("Show all opens the Activity page; the filter shows one app's sessions", async ({ page }) => {
  await open(page, "worked");
  await recent(page).getByRole("button", { name: "Show all" }).click();
  await expect(settings(page).getByRole("heading", { name: "Activity", level: 1 })).toBeFocused();
  await expect(settings(page).getByRole("link", { name: "Activity" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const filter = settings(page).getByRole("group", { name: "Show" });
  await filter.getByRole("button", { name: "Cursor" }).click();
  await expect(settings(page).getByText("Tagged 3 items wayfinding")).toBeVisible();
  await expect(settings(page).getByText("Created collection Picks")).toHaveCount(0);
  await filter.getByRole("button", { name: "All apps" }).click();
  await expect(settings(page).getByText("Created collection Picks")).toBeVisible();
  await settings(page).getByRole("link", { name: "Agents" }).click();
  await expect(settings(page).getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
});

test("with nothing done yet, the column says so and offers no Show all", async ({ page }) => {
  await open(page, "paired");
  await expect(recent(page)).toContainText("Nothing yet");
  await expect(recent(page).getByRole("button", { name: "Show all" })).toHaveCount(0);
});
