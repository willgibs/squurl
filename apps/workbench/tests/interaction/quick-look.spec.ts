import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Space in the grid asks the host for Quick Look (view.quick-look and app.keyboard in docs/parity.yaml). The host is
// the fake one (src/shell/fakeHost.ts): it records the call and opens nothing, so the system's
// panel never shows. The Mac host's own messages are tested in apps/mac-ui/src/hosts.test.ts.

test.describe.configure({ timeout: 180_000 });

test.beforeEach(async ({ page }) => {
  // The story with the fake host and a full grid; nothing of its translocated card is read.
  await openStory(page, "app-temporary-place--card");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
});

const calls = (page: Page, name: string) =>
  page.evaluate(
    (n) => (window.__hostMock?.calls ?? []).filter(([c]) => c === n).map(([, v]) => v),
    name,
  );

/** Selects the first three cards, the last one clicked being the focused one. */
async function selectThree(page: Page): Promise<string[]> {
  await page.getByRole("option").nth(0).click();
  await page
    .getByRole("option")
    .nth(1)
    .click({ modifiers: ["ControlOrMeta"] });
  await page
    .getByRole("option")
    .nth(2)
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByRole("option", { selected: true })).toHaveCount(3);
  return page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return [0, 1, 2].map((i) => String(ctl?.rows.idAt(i)));
  });
}

test("Space on three selected saves reaches the host once, with the three ids and the focused one's place", async ({
  page,
}) => {
  const ids = await selectThree(page);
  await page.keyboard.press("Space");
  await expect.poll(() => calls(page, "quickLook")).toHaveLength(1);
  const [value] = await calls(page, "quickLook");
  const [list, index] = (value ?? "@").split("@");
  expect([...(list ?? "").split(",")].sort()).toEqual([...ids].sort());
  // The focused card is the last one clicked, and the call says where it stands in the list.
  expect((list ?? "").split(",")[Number(index)]).toBe(ids[2]);
  expect(await calls(page, "closeQuickLook")).toEqual([]);
});

test("a second Space closes it, and a change of view closes it too", async ({ page }) => {
  await selectThree(page);
  await page.keyboard.press("Space");
  await expect.poll(() => calls(page, "quickLook")).toHaveLength(1);
  await page.keyboard.press("Space");
  await expect.poll(() => calls(page, "closeQuickLook")).toEqual([""]);
  expect(await calls(page, "quickLook")).toHaveLength(1);
  // Open again, then leave the view: the panel is closed once more.
  await page.keyboard.press("Space");
  await expect.poll(() => calls(page, "quickLook")).toHaveLength(2);
  await page.getByRole("link", { name: /^Inbox/ }).click();
  await expect.poll(() => calls(page, "closeQuickLook")).toHaveLength(2);
});
