import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// The sidebar in a narrow window: it folds by itself, and slides over the page when it is asked for,
// by its button, by ⌃⌘S or by items that are dragged. What is remembered of it stays as it was.

const NARROW = { width: 720, height: 600 };
const WIDE = { width: 1100, height: 700 };
test.use({ viewport: NARROW });

const rail = (page: Page) => page.locator(".sq-shell-rail");
/** By its first word: Inbox says its count too. */
const row = (page: Page, name: string) =>
  rail(page).getByRole("link", { name: new RegExp(`^${name}\\b`) });
const shows = (page: Page) => page.getByRole("button", { name: "Show Sidebar", exact: true });
const hides = (page: Page) => page.getByRole("button", { name: "Hide Sidebar", exact: true });
const card = (page: Page, idx: number) =>
  page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);
const leftOf = async (page: Page) => (await card(page, 0).boundingBox())?.x;
const stored = (page: Page) =>
  page.evaluate(() => window.__storyPreferencesKept?.initial["rail.hidden"] ?? null);

/** Slid all the way in: until then its rows are on their way. */
const inPlace = (page: Page) =>
  expect.poll(async () => (await rail(page).boundingBox())?.x).toBe(8);

async function open(page: Page, story = "app-rail-hidden--shown-720"): Promise<void> {
  await openStory(page, story);
  await expect(card(page, 0)).toBeVisible();
}

test("folded, it slides over the page by its button, and goes once the pointer has left it", async ({
  page,
}) => {
  await open(page);
  await expect(rail(page)).toHaveCount(0);
  expect(await leftOf(page)).toBe(16);

  await shows(page).click();
  await expect(rail(page)).toBeVisible();
  // The page under it stays where it is, and there is one sidebar button.
  expect(await leftOf(page)).toBe(16);
  await expect(hides(page)).toHaveAttribute("aria-expanded", "true");
  await expect(shows(page)).toHaveCount(0);
  // It stays for as long as the pointer is on it.
  await row(page, "Inbox").hover();
  await page.waitForTimeout(700);
  await expect(rail(page)).toBeVisible();
  await row(page, "Inbox").click();
  await expect(row(page, "Inbox")).toHaveAttribute("aria-current", "page");
  await expect(rail(page)).toBeVisible();
  await page.mouse.move(600, 300);
  await expect(rail(page)).toHaveCount(0);
  // None of it is remembered.
  expect(await stored(page)).toBeNull();
});

test("a press beside it puts it away, and so does its own button", async ({ page }) => {
  await open(page);
  await shows(page).click();
  await expect(rail(page)).toBeVisible();
  await card(page, 1).click();
  await expect(rail(page)).toHaveCount(0);
  await shows(page).click();
  await hides(page).click();
  await expect(rail(page)).toHaveCount(0);
  await expect(shows(page)).toBeVisible();
});

test("by the keys: they are in it at once, a row chosen puts it away, and Escape does", async ({
  page,
  browserName,
}) => {
  await open(page);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".sq-shell-grid :focus")).toHaveCount(1);
  await page.keyboard.press("Control+Meta+s");
  await expect(row(page, "All")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rail(page)).toHaveCount(0);
  // The keys go on from the pictures.
  await expect(page.locator(".sq-shell-grid :focus")).toHaveCount(1);

  await page.keyboard.press("Control+Meta+s");
  await expect(row(page, "All")).toBeFocused();
  await page.keyboard.press(tabKey(browserName));
  await expect(row(page, "Inbox")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rail(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
  await page.keyboard.press("Control+Meta+s");
  await expect(row(page, "Inbox")).toHaveAttribute("aria-current", "page");
});

test("the window's width folds it and brings it back, but never from under a pointer or the focus", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize(WIDE);
  await open(page);
  await expect(rail(page)).toBeVisible();
  await page.mouse.move(700, 400);
  await page.setViewportSize(NARROW);
  await expect(rail(page)).toHaveCount(0);
  await page.setViewportSize(WIDE);
  await expect(rail(page)).toBeVisible();
  expect(await leftOf(page)).toBe(220);

  // The pointer is on it: it stays over the page until that has left.
  await row(page, "Inbox").hover();
  await page.setViewportSize(NARROW);
  await expect.poll(() => leftOf(page)).toBe(16);
  await page.waitForTimeout(700);
  await expect(rail(page)).toBeVisible();
  await page.mouse.move(600, 300);
  await expect(rail(page)).toHaveCount(0);

  // The keys are in it.
  await page.setViewportSize(WIDE);
  await row(page, "Inbox").focus();
  await page.keyboard.press(tabKey(browserName));
  await expect(row(page, "Rediscover")).toBeFocused();
  await page.setViewportSize(NARROW);
  await expect.poll(() => leftOf(page)).toBe(16);
  await page.waitForTimeout(700);
  await expect(row(page, "Rediscover")).toBeFocused();
});

test("hidden by hand in a wide window, it is hidden there after a narrow one too", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await open(page);
  await hides(page).click();
  await page.setViewportSize(NARROW);
  await shows(page).click();
  await expect(rail(page)).toBeVisible();
  await page.setViewportSize(WIDE);
  await expect(rail(page)).toHaveCount(0);
  expect(await stored(page)).toBe("true");
});

test("items that are dragged bring it: they are dropped on a collection, and it goes", async ({
  page,
}) => {
  await open(page, "app-dragging--playground");
  await expect(rail(page)).toHaveCount(0);
  const b = await card(page, 1).boundingBox();
  if (!b) throw new Error("no card");
  await page.mouse.move(b.x + b.width / 2, b.y + 100);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 20, b.y + 120, { steps: 4 });
  await expect(rail(page)).toBeVisible();
  // Hidden can take them, so it is there while they are dragged.
  await expect(row(page, "Hidden")).toBeVisible();
  await inPlace(page);
  const to = await row(page, "Interiors").boundingBox();
  if (!to) throw new Error("no row");
  await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 8 });
  await expect(row(page, "Interiors")).toHaveAttribute("data-drop-target", "");
  await page.mouse.up();
  await expect(page.locator(".sq-toast")).toContainText("Interiors");
  await page.mouse.move(600, 300);
  await expect(rail(page)).toHaveCount(0);
});

test("files dragged in bring it too, and it goes with them", async ({ page }) => {
  await open(page, "app-dragging--playground");
  const drag = (type: string, x: number) =>
    page.evaluate(
      ([type, x]) => {
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array([1])], "a.png", { type: "image/png" }));
        const at = { clientX: x as number, clientY: 300, bubbles: true, cancelable: true };
        const el = document.elementFromPoint(x as number, 300) ?? document.body;
        el.dispatchEvent(new DragEvent(type as string, { ...at, dataTransfer: data }));
      },
      [type, x],
    );
  await drag("dragenter", 500);
  // One says that there are files, the next that the sidebar is asked for; many come a second.
  await expect(async () => {
    await drag("dragover", 500);
    await expect(rail(page)).toBeVisible({ timeout: 200 });
  }).toPass();
  await expect(rail(page)).toBeVisible();
  await drag("dragleave", 500);
  await expect(rail(page)).toHaveCount(0);
});

const note = (page: Page) => page.locator(".sq-shell-update");

test("over the page it has the note about an update, which waits while it is folded", async ({
  page,
}) => {
  await open(page, "app-updates--note");
  await expect(rail(page)).toHaveCount(0);
  await expect(note(page)).toHaveCount(0);

  await shows(page).click();
  await expect(rail(page).locator(note(page))).toContainText("is ready");
  await inPlace(page);
  for (const name of ["Restart to Update", "Later"])
    await expect(note(page).getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  // It leaves with the sidebar, and is there again with it.
  await row(page, "Inbox").hover();
  await page.mouse.move(600, 300);
  await expect(rail(page)).toHaveCount(0);
  await expect(note(page)).toHaveCount(0);
  await shows(page).click();

  // Put away by the keys, the focus goes on in the sidebar, which stays.
  await note(page).getByRole("button", { name: "Later" }).focus();
  await page.keyboard.press("Enter");
  await expect(note(page)).toHaveCount(0);
  await expect(rail(page).locator(":focus")).toHaveCount(1);
  await page.waitForTimeout(700);
  await expect(rail(page)).toBeVisible();
});

test("that backups fail is said in it while it is there, and else at the foot of the page", async ({
  page,
}) => {
  await open(page, "app-backups--no-access-small");
  const toast = page.locator(".sq-toast").filter({ hasText: "Backups are not working" });
  await expect(toast).toBeVisible();
  await shows(page).click();
  await inPlace(page);
  // At the page's foot it would lie over Hidden and Trash.
  await expect(rail(page).locator(note(page))).toContainText("Backups are not working");
  await expect(toast).toHaveCount(0);
  await row(page, "Inbox").hover();
  await page.mouse.move(600, 300);
  await expect(rail(page)).toHaveCount(0);
  await expect(toast).toBeVisible();

  // Read in the one place, it is read in the other.
  await shows(page).click();
  await inPlace(page);
  await note(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(note(page)).toHaveCount(0);
  await row(page, "Inbox").hover();
  await page.mouse.move(600, 300);
  await expect(rail(page)).toHaveCount(0);
  await expect(toast).toHaveCount(0);
});

test("the samples keep it: the way back is in it", async ({ page }) => {
  await openStory(page, "app-first-launch--samples-open");
  await expect(rail(page)).toBeVisible();
});

test.describe("by a finger", () => {
  test.use({ hasTouch: true });
  const tap = async (page: Page, at: ReturnType<typeof row>) => {
    const box = await at.boundingBox();
    if (!box) throw new Error("nothing to tap");
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  };

  test("it stays until a row is chosen or the page beside it is pressed", async ({ page }) => {
    await open(page);
    await tap(page, shows(page));
    await inPlace(page);
    // A finger that lifts has not left it: a scroll in it ends the same way.
    await rail(page).evaluate((el) => {
      const init = { pointerType: "touch", bubbles: false };
      el.dispatchEvent(new PointerEvent("pointerleave", init));
    });
    await page.waitForTimeout(700);
    await expect(rail(page)).toBeVisible();
    await tap(page, row(page, "Inbox"));
    await expect(rail(page)).toHaveCount(0);
    await tap(page, shows(page));
    await inPlace(page);
    await expect(row(page, "Inbox")).toHaveAttribute("aria-current", "page");
    await page.touchscreen.tap(600, 400);
    await expect(rail(page)).toHaveCount(0);
  });
});
