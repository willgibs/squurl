import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// Get Picture on the mock core (src/shell/GetPicture.stories.tsx): from the page of a link that is
// open, from its card, and for a selection. What a visit asks of the web is the core's, tested there.

test.use({ viewport: { width: 1280, height: 800 } });

const HELD = "app-get-picture--held";
const TITLED = "app-get-picture--held-with-titles";
const card = (page: Page, name: string | RegExp) =>
  page.locator(".sq-grid").getByRole("option", { name }).first();
const row = (page: Page, name: string | RegExp) =>
  page.getByRole("menu").getByRole("menuitem", { name, exact: typeof name === "string" });
const line = (page: Page) => page.getByRole("region", { name: "Getting pictures" });
const asked = (page: Page) => page.evaluate(() => window.__visits?.asked ?? []);
const waiting = (page: Page) => page.evaluate(() => window.__visits?.waiting() ?? 0);
const release = (page: Page, count?: number) =>
  page.evaluate((n) => window.__visits?.release(n), count);
/** Lets every visit through, the later ones too. */
const releaseAll = async (page: Page) => {
  await expect
    .poll(async () => {
      await release(page);
      return line(page).getByRole("button", { name: "Stop" }).count();
    })
    .toBe(0);
};

test.describe("where a link is open", () => {
  // A toast that can take the focus is a dialog too.
  const stage = (page: Page) => page.locator(".sq-morph[role='dialog']");
  const verbs = (page: Page) => page.locator(".sq-focus-page-verbs");
  const said = (page: Page) => page.locator(".sq-focus-page-said");

  test("one press visits it once, and its picture takes the page's place", async ({ page }) => {
    await openStory(page, HELD);
    await card(page, /^ondel\.example/).dblclick();
    await expect(stage(page)).toBeVisible();
    // Opening it asked nothing of anybody.
    expect(await asked(page)).toEqual([]);
    const get = stage(page).getByRole("button", { name: "Get Picture" });
    await expect
      .poll(() => page.locator(".sq-focus-page").evaluate((el) => el.getAnimations().length))
      .toBe(0);
    const before = await verbs(page).boundingBox();
    const width = (await get.boundingBox())?.width;
    await get.click();
    await expect(said(page)).toHaveText("Visiting ondel.example…");
    const stop = stage(page).getByRole("button", { name: "Stop" });
    // Nothing moved, the button's own edge included.
    expect(await verbs(page).boundingBox()).toEqual(before);
    expect((await stop.boundingBox())?.width).toBe(width);
    expect(await asked(page)).toEqual(["https://ondel.example/"]);

    await release(page);
    const picture = page.locator(".sq-morph-image");
    await expect(picture).toBeVisible();
    await expect
      .poll(() => picture.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
      .toBe(true);
    await expect(page.locator(".sq-focus-page")).toHaveCount(0);
    await expect(stage(page)).toHaveAccessibleName("Ondel Glassworks");
    const toast = page.locator(FRONT_TOAST);
    await expect(toast).toContainText("Got the picture and a title.");
    // The focus did not fall out of the view with the button that had it.
    expect(await page.evaluate(() => !!document.activeElement?.closest(".sq-morph"))).toBe(true);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(get).toBeVisible();
    await expect(stage(page)).toHaveAccessibleName(/ondel\.example/);
  });

  test("Stop, by pointer and by key, leaves it as it was", async ({ page }) => {
    await openStory(page, HELD);
    await card(page, /^ondel\.example/).dblclick();
    const get = stage(page).getByRole("button", { name: "Get Picture" });
    await get.click();
    await stage(page).getByRole("button", { name: "Stop" }).click();
    await expect(get).toBeVisible();
    await expect(said(page)).toHaveText("");
    expect(await waiting(page)).toBe(0);
    await get.focus();
    // Held down it is one press.
    await page.keyboard.down("Enter");
    for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(stage(page).getByRole("button", { name: "Stop" })).toBeFocused();
    expect(await asked(page)).toHaveLength(2);
    await page.keyboard.press("Enter");
    await expect(get).toBeFocused();
  });

  test("a page that offers none, or is not there, says so and keeps saying it", async ({
    page,
  }) => {
    await openStory(page, TITLED);
    await card(page, /^How a small press/).dblclick();
    await stage(page).getByRole("button", { name: "Get Picture" }).click();
    await release(page);
    await expect(said(page)).toHaveText("This page offers no picture.");
    await expect(page.locator(FRONT_TOAST)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(stage(page)).toBeHidden();
    await card(page, /^How a small press/).dblclick();
    await expect(said(page)).toHaveText("This page offers no picture.");
    await page.keyboard.press("Escape");
    await card(page, /^gone\.example/).dblclick();
    await stage(page).getByRole("button", { name: "Get Picture" }).click();
    await release(page);
    await expect(said(page)).toHaveText("This page is not there any more.");
  });
});

test("from a card: its foot says that it is on its way, and the line has Stop and Undo", async ({
  page,
}) => {
  await openStory(page, HELD);
  const ondel = card(page, /^ondel\.example/);
  await ondel.click({ button: "right" });
  await row(page, "Get Picture").click();
  await expect(ondel).toContainText("Getting its picture…");
  await expect(line(page)).toContainText("Getting its picture");
  // Asked for already, it cannot be asked for again.
  await ondel.click({ button: "right" });
  await expect(row(page, "Open Link")).toBeVisible();
  await expect(row(page, "Get Picture")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await release(page);
  await expect(line(page)).toContainText("Got the picture and a title.");
  await expect(card(page, "Ondel Glassworks").locator("img")).toBeVisible();
  await line(page).getByRole("button", { name: "Undo" }).click();
  await expect(line(page)).toBeHidden();
  await expect(card(page, /^ondel\.example/)).toBeVisible();
  await expect(card(page, "Ondel Glassworks")).toHaveCount(0);
});

test("a selection says how many visits it is, and names what did not come", async ({
  page,
  browserName,
}) => {
  await openStory(page, HELD);
  await card(page, /^ondel\.example/).click();
  await page.keyboard.press("Meta+a");
  await card(page, /^ondel\.example/).click({ button: "right" });
  await row(page, "Get 14 Pictures").click();
  await expect(line(page)).toContainText("0 of 14");
  // A few at once, whatever the number.
  expect(await waiting(page)).toBe(4);
  await release(page, 1);
  await expect(line(page)).toContainText("1 of 14");
  await releaseAll(page);
  await expect(line(page)).toContainText("Got 11 pictures.");
  await line(page).getByRole("button", { name: "1 page offers none" }).click();
  const list = page.getByRole("dialog", { name: "Offer no picture" });
  await expect(list).toContainText("How a small press keeps its margins");
  await page.keyboard.press("Escape");
  await line(page).getByRole("button", { name: "2 could not be read" }).click();
  const unread = page.getByRole("dialog", { name: "Could not be read" });
  await expect(unread).toContainText("Not there any more");
  await expect(unread).toContainText("Not reached");
  await page.keyboard.press("Escape");
  // Tab comes to each of them, in the order they stand in.
  const tab = tabKey(browserName);
  await line(page).getByRole("button", { name: "1 page offers none" }).focus();
  for (const name of ["2 could not be read", "Undo", "Close"]) {
    await page.keyboard.press(tab);
    await expect(line(page).getByRole("button", { name })).toBeFocused();
  }
  for (const name of ["Undo", "2 could not be read", "1 page offers none"]) {
    await page.keyboard.press(`Shift+${tab}`);
    await expect(line(page).getByRole("button", { name })).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  // While the list has the focus Cmd+Z is not the library's: it goes back to where it was opened.
  await expect(line(page).getByRole("button", { name: "1 page offers none" })).toBeFocused();
  // It stays until it was read, and one Cmd+Z takes the whole press back.
  await page.keyboard.press("Meta+z");
  await expect(line(page)).toBeHidden();
  await expect(card(page, /^ondel\.example/)).toBeVisible();
  await expect(card(page, /^How a small press/)).toHaveCount(0);
});

test("Stop keeps what came and begins nothing more", async ({ page }) => {
  await openStory(page, HELD);
  await card(page, /^ondel\.example/).click();
  await page.keyboard.press("Meta+a");
  await card(page, /^ondel\.example/).click({ button: "right" });
  await row(page, "Get 14 Pictures").click();
  await release(page, 1);
  await expect(line(page)).toContainText("1 of 14");
  await expect.poll(() => asked(page)).toHaveLength(5);
  await line(page).getByRole("button", { name: "Stop" }).click();
  await expect(line(page)).toContainText("Stopped. Got 1 picture.");
  expect(await waiting(page)).toBe(0);
  expect(await asked(page)).toHaveLength(5);
  await expect(page.getByText("Getting its picture…")).toHaveCount(0);
});

test("a link that is open while many are visited waits with them", async ({ page }) => {
  await openStory(page, HELD);
  await card(page, /^ondel\.example/).click();
  await page.keyboard.press("Meta+a");
  await card(page, /^ondel\.example/).click({ button: "right" });
  await row(page, "Get 14 Pictures").click();
  await card(page, /^weftwork\.example/).dblclick();
  const stage = page.getByRole("dialog");
  // Its Stop would end them all, so it has none.
  await expect(stage.getByRole("button", { name: "Get Picture" })).toBeDisabled();
  await expect(page.locator(".sq-focus-page-said")).toHaveText("Visiting weftwork.example…");
  await expect(line(page)).toBeHidden();
});

test("the command palette asks for the link that is open, or those selected", async ({ page }) => {
  await openStory(page, HELD);
  await card(page, /^ondel\.example/).click();
  await card(page, /^tarn\.example/).click({ modifiers: ["Meta"] });
  await page.keyboard.press("Meta+k");
  await page.getByRole("option", { name: "Get 2 Pictures" }).click();
  await expect.poll(() => asked(page)).toEqual(["https://ondel.example/", "https://tarn.example/"]);
  await releaseAll(page);
  await card(page, /^marl\.example/).dblclick();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Meta+k");
  await page.getByRole("option", { name: "Get Picture", exact: true }).click();
  await expect.poll(() => asked(page)).toHaveLength(3);
  await expect(page.locator(".sq-focus-page-said")).toHaveText("Visiting marl.example…");
});

test("nothing offers it where no page can be visited", async ({ page }) => {
  await openStory(page, "app-cards-without-pictures--mixed");
  await page
    .getByRole("option", { name: /^example\.org/ })
    .first()
    .click({ button: "right" });
  await expect(row(page, "Open Link")).toBeVisible();
  await expect(row(page, /^Get /)).toHaveCount(0);
});

test("the toast that says a link was added offers its picture before Undo", async ({ page }) => {
  await openStory(page, HELD);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "https://ondel.example/new");
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  const toast = page.locator(FRONT_TOAST);
  await expect(toast).toContainText("Added a link.");
  await expect(toast.getByRole("button")).toHaveText(["Get Picture", "Undo"]);
  // Saving it visited nothing.
  expect(await asked(page)).toEqual([]);
  await toast.getByRole("button", { name: "Get Picture" }).click();
  await expect(toast).toHaveCount(0);
  await expect.poll(() => asked(page)).toEqual(["https://ondel.example/new"]);
  await expect(line(page)).toContainText("Getting its picture");
});
