// A collection saved as one file: the panel says what goes along and what stays before anything is
// made, asks about what is private, and the file is saved, shared or dragged from it. What the Mac
// would do is the story's: it notes what it was asked for.
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const panel = (page: Page) => page.locator(".sq-file-panel");
const end = (page: Page) => panel(page).locator(".sq-file-panel-end p");
const asked = (page: Page) => page.evaluate(() => window.__fileMock?.asked ?? []);
const toast = (page: Page) => page.locator(".sq-toast");
const story = (name: string) => `shell-collection-file--${name}`;

test("it says what goes along, asks nothing it need not, and Return saves", async ({ page }) => {
  await openStory(page, story("making"));
  await expect(panel(page)).toHaveAccessibleName("Save “Blue kitchen” as a File");
  await expect(panel(page).getByRole("switch")).toHaveCount(0);
  await expect(panel(page)).toContainText("Places are taken out.");
  await expect(end(page)).toHaveText(/^30 items, [\d.]+ .B$/);
  await expect(panel(page).getByRole("button", { name: "Save…" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toast(page)).toContainText("Saved “Blue kitchen”");
  await expect(panel(page)).toHaveCount(0);
  expect(await asked(page)).toEqual([
    expect.stringMatching(
      /^save .*"notes":false,"details":false,"descriptions":false,"places":false/,
    ),
  ]);
  // The keys are with the cards again.
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".sq-shell-grid .sq-grid-card:focus")).toHaveCount(1);
});

test("what is private is asked about, off, and stays as it is said", async ({ page }) => {
  await openStory(page, story("making-asks"));
  const all = panel(page).getByRole("switch");
  await expect(all).toHaveCount(4);
  for (const name of ["Include notes", "Include details", "Include descriptions", "Include places"])
    await expect(panel(page).getByRole("switch", { name })).not.toBeChecked();
  await expect(panel(page)).toContainText(
    "2 pictures stay out, as their places cannot be taken out",
  );
  await expect(panel(page)).toContainText(
    "2 hidden items, 1 item without its file, and 1 file of another kind stay here",
  );
  await expect(end(page)).toContainText("Larger than most mail takes");
  await panel(page).getByRole("switch", { name: "Include places" }).click();
  await expect(panel(page)).not.toContainText("stay out");
  await expect(panel(page)).toContainText("the camera, the author and the place.");
  await expect(end(page)).toContainText("32 items");
  await panel(page).getByRole("switch", { name: "Include descriptions" }).click();
  await panel(page).getByRole("button", { name: "Share…" }).click();
  await expect(toast(page)).toContainText("2 videos could not be checked for a place.");
  await expect(panel(page)).toBeVisible();
  expect(await asked(page)).toEqual([
    expect.stringMatching(
      /^share .*"notes":false,"details":false,"descriptions":true,"places":true/,
    ),
  ]);
});

test("the small file is dragged, made ready as the pointer rests on it", async ({ page }) => {
  await openStory(page, story("making"));
  const file = panel(page).locator(".sq-file-panel-page");
  await expect(file.locator("img").first()).toBeVisible();
  await file.hover();
  await expect.poll(async () => (await asked(page))[0]).toMatch(/^ready /);
  await page.mouse.down();
  await page.mouse.move(20, 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await asked(page)).at(-1)).toMatch(/^drag /);
  await expect(panel(page)).toBeVisible();
});

test("why there is no file is said in words, and the panel stays", async ({ page }) => {
  await openStory(page, story("making-refused"));
  await panel(page).getByRole("button", { name: "Save…" }).click();
  await expect(toast(page)).toContainText("Could not save “Blue kitchen”");
  await expect(toast(page)).toContainText("There is not enough room for it on the disk.");
  await expect(panel(page)).toBeVisible();
});

test("a shelf's menu has it, and Escape gives the focus back to the shelf", async ({ page }) => {
  await openStory(page, story("making"));
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+2");
  const shelf = page.locator(".sq-collection").filter({ hasText: "Blue kitchen" });
  await shelf.locator("[data-collection]").focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Save as File…" }).click();
  await expect(panel(page)).toHaveAccessibleName("Save “Blue kitchen” as a File");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(shelf.locator("[data-collection]")).toBeFocused();
});

test("its row in the sidebar has it too, and the panel stands at the row", async ({ page }) => {
  await openStory(page, story("making"));
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  const row = page.locator(".sq-shell-rail .sq-rail-row", { hasText: "Blue kitchen" });
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Save as File…" }).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toHaveAccessibleName("Save “Blue kitchen” as a File");
  const [at, stands] = await Promise.all([row.boundingBox(), panel(page).boundingBox()]);
  expect(Math.abs((stands?.x ?? 0) - (at?.x ?? 0))).toBeLessThan(24);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(row).toBeFocused();
});

test("in the smallest window all of it is in sight", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 500 });
  await openStory(page, story("making-asks"));
  for (const name of ["Share…", "Save…"])
    await expect(panel(page).getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  await expect(panel(page).locator(".sq-popover-title")).toBeInViewport({ ratio: 1 });
});
