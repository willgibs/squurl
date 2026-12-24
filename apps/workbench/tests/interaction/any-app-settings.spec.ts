import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const row = (page: Page) =>
  page.locator(".sq-settings-row").filter({ hasText: "Squurl from any app" });
const caps = (page: Page) => row(page).locator(".sq-settings-keys");
const paused = (page: Page) => page.evaluate(() => window.__anyAppShell?.paused ?? []);
const story = (name: string) => `app-any-app-in-settings--${name}`;

test("off, the suggested shortcut is one press away, and one more turns it off", async ({
  page,
}) => {
  await openStory(page, story("off"));
  await expect(row(page)).toContainText("search, copy, drag");
  await row(page).getByRole("button", { name: "Use Control Shift Space" }).click();
  await expect(caps(page)).toHaveText("⌃⇧Space");
  await expect(row(page)).toContainText("Works while Squurl is running");
  await row(page).getByRole("button", { name: "Turn Off" }).click();
  await expect(caps(page)).toHaveCount(0);
});

test("a shortcut is pressed, refused with its reason, and pressed again", async ({ page }) => {
  await openStory(page, story("off"));
  await row(page).getByRole("button", { name: "Choose Shortcut…" }).click();
  await expect(row(page).getByRole("button", { name: "Press Keys…" })).toBeFocused();
  expect(await paused(page)).toEqual([true]);
  await page.keyboard.press("Shift+k");
  await expect(row(page)).toContainText("needs ⌘ or ⌃");
  await page.keyboard.press("Meta+c");
  await expect(row(page)).toContainText("Nearly every app uses that shortcut");
  await page.keyboard.press("Control+Meta+k");
  await expect(caps(page)).toHaveText("⌃⌘K");
  await expect(row(page).getByRole("button", { name: "Change…" })).toBeFocused();
});

test("Escape leaves it as it was, and Settings open; so does closing Settings", async ({
  page,
}) => {
  await openStory(page, story("on"));
  await row(page).getByRole("button", { name: "Change…" }).click();
  await page.keyboard.press("Escape");
  await expect(caps(page)).toHaveText("⌃⇧Space");
  expect((await paused(page)).at(-1)).toBe(false);
  await row(page).getByRole("button", { name: "Change…" }).click();
  await page.getByRole("button", { name: "Close" }).first().click();
  await expect.poll(async () => (await paused(page)).at(-1)).toBe(false);
});

test("it is offered once, after a drag another app took", async ({ page }) => {
  await openStory(page, story("closed"));
  await expect(page.locator(".sq-grid-card img").first()).toBeVisible();
  const drag = () =>
    page
      .locator(".sq-shell-grid [role='option']")
      .first()
      .evaluate(async (el) => {
        const box = el.getBoundingClientRect();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        const at = async (type: string, x: number) => {
          const buttons = type === "pointerup" ? 0 : 1;
          const mouse = { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons };
          const where = { clientX: x, clientY: y, bubbles: true, cancelable: true };
          el.dispatchEvent(new PointerEvent(type, { ...mouse, ...where }));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        };
        await at("pointerdown", x);
        await at("pointermove", x + 20);
        await at("pointermove", -40);
        await at("pointerup", -40);
      });
  const offer = page.getByText("A shortcut can bring Squurl to the app you are in");
  await drag();
  await expect(offer).toBeVisible();
  await page.getByRole("button", { name: "Choose Shortcut…" }).click();
  await expect(row(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(offer).toHaveCount(0);
  await drag();
  await page.waitForTimeout(500);
  await expect(offer).toHaveCount(0);
});
