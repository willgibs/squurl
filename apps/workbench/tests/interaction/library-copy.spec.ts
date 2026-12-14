import { expect as baseExpect, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The failure screen of a damaged library (lane SN1): the newest good copy is offered, and its
// question changes nothing until it is answered, then asks the host once.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

declare global {
  interface Window {
    __openedCopies?: string[];
  }
}

const opened = (page: import("@playwright/test").Page) =>
  page.evaluate(() => [...(window.__openedCopies ?? [])]);

test("Cancel changes nothing, and Open Copy asks the host once", async ({ page }) => {
  await openStory(page, "app-shell--damaged-with-copy");
  const action = page.getByRole("button", { name: /^Open the Copy from / });
  await expect(action).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

  await action.click();
  const question = page.getByRole("dialog", { name: "Open this copy?" });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  expect(await opened(page)).toEqual([]);

  await action.click();
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Open Copy" }).dblclick();
  await expect.poll(() => opened(page)).toEqual(["2026-12-07T14:30:00Z"]);
  // Guard: still once a moment later; a second call would come after the first.
  await page.waitForTimeout(300);
  expect(await opened(page)).toEqual(["2026-12-07T14:30:00Z"]);
});

test("a library that is only locked offers no copy", async ({ page }) => {
  await openStory(page, "app-shell--error-state");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Open the Copy/ })).toHaveCount(0);
});

test("by keyboard: Escape returns focus to the action, and a held Return asks once", async ({
  page,
}) => {
  await openStory(page, "app-shell--damaged-with-copy");
  const action = page.getByRole("button", { name: /^Open the Copy from / });
  await action.focus();
  await page.keyboard.press("Enter");
  const question = page.getByRole("dialog", { name: "Open this copy?" });
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toBeHidden();
  await expect(action).toBeFocused();
  expect(await opened(page)).toEqual([]);

  await page.keyboard.press("Enter");
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Open Copy" }).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(() => opened(page)).toEqual(["2026-12-07T14:30:00Z"]);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await opened(page)).toEqual(["2026-12-07T14:30:00Z"]);
});
