import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const story = (name: string) => `app-from-any-app--${name}`;
const asked = (page: Page) => page.evaluate(() => window.__anyApp?.asked ?? []);
const names = async (page: Page) => (await asked(page)).map(([what]) => what);
const field = (page: Page) => page.getByRole("combobox", { name: "Search the library" });
const chosen = (page: Page) => page.locator(".sq-any-tile[data-state]");

test("opened: the keyboard is in the field, and Return copies what is first", async ({ page }) => {
  await openStory(page, story("opened"));
  await expect(field(page)).toBeFocused();
  // As the window's own search says.
  await expect(field(page)).toHaveAttribute("placeholder", "Search the library");
  await expect(page.getByText("Recently saved")).toBeVisible();
  await expect(page.getByText("Recently opened")).toBeVisible();
  await expect(page.locator(".sq-any-message")).toHaveCount(0);
  expect(await names(page)).toContain("drawn");
  await expect(chosen(page)).toHaveAttribute("data-state", "first");
  await page.keyboard.press("Enter");
  await expect(chosen(page)).toContainText("Copied");
  expect((await names(page)).slice(-2)).toEqual(["copyPicture", "copied"]);
});

test("Return right after the words copies what they find, not what was there before", async ({
  page,
}) => {
  await openStory(page, story("opened"));
  await page.evaluate(() =>
    window.__anyApp?.library.setLatency((command) => (command === "items.query" ? 400 : 0)),
  );
  await page.keyboard.type("vase");
  await page.keyboard.press("Enter");
  expect(await names(page)).not.toContain("copyPicture");
  await expect(page.locator(".sq-any-tile")).toHaveCount(9);
  const first = (await page.locator(".sq-any-tile").first().getAttribute("id"))?.slice(7);
  await expect.poll(async () => (await asked(page)).at(-2)).toEqual(["copyPicture", [first]]);
  // Another letter after Return takes it back.
  const before = (await names(page)).filter((n) => n === "copyPicture").length;
  await page.keyboard.type("s");
  await page.keyboard.press("Enter");
  await page.keyboard.type("x");
  await expect(page.getByText("No results")).toBeVisible();
  expect((await names(page)).filter((n) => n === "copyPicture")).toHaveLength(before);
});

test("the field is empty and has the caret before the first keys come, however late the pictures", async ({
  page,
}) => {
  await openStory(page, story("found"));
  await page.evaluate(() => {
    const test = window.__anyApp;
    test?.library.setLatency(300);
    test?.asked.splice(0);
    test?.open();
  });
  expect(await names(page)).toEqual(["takesKeys"]);
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
  // Nothing of the last search stands there while the new words are looked for.
  await page.keyboard.type("amphora");
  await expect(page.locator(".sq-any-tile")).toHaveCount(0);
  await expect(page.locator(".sq-any-tile")).not.toHaveCount(0);
  await expect.poll(() => names(page)).toEqual(["takesKeys", "drawn"]);
  await expect(field(page)).toHaveValue("amphora");
});

test("a space is typed until an arrow goes among the pictures; there it looks", async ({
  page,
}) => {
  await openStory(page, story("opened"));
  await page.keyboard.type("vase with");
  await expect(field(page)).toHaveValue("vase with");
  await field(page).fill("vase");
  await expect(page.locator(".sq-any-tile")).toHaveCount(9);
  await page.keyboard.press("ArrowDown");
  await expect(chosen(page)).toHaveAttribute("data-state", "active");
  await page.keyboard.press("Space");
  await expect(page.locator(".sq-any-large")).toBeVisible();
  await expect(field(page)).toBeFocused();
  // The next one, looked at in its turn; Escape goes back, and only then away.
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".sq-any-large")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-any-large")).toHaveCount(0);
  expect(await names(page)).not.toContain("close");
  // A letter goes on with the words.
  await page.keyboard.type("s");
  await expect(field(page)).toHaveValue("vases");
  await page.keyboard.press("Escape");
  expect((await names(page)).at(-1)).toBe("close");
});

test("Return while an input method composes is the input method's", async ({ page }) => {
  await openStory(page, story("opened"));
  await field(page).evaluate((el) => {
    for (const key of ["Enter", "Escape", "ArrowDown"])
      el.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true }));
  });
  expect(await names(page)).not.toContain("copyPicture");
  expect(await names(page)).not.toContain("close");
  await expect(chosen(page)).toHaveAttribute("data-state", "first");
});

test("Command-Return opens it in Squurl, a click copies, a refusal is said", async ({ page }) => {
  await openStory(page, story("found"));
  await page.keyboard.press("Meta+Enter");
  expect((await names(page)).at(-1)).toBe("show");
  await page.evaluate(() => {
    if (window.__anyApp) window.__anyApp.refuse = true;
  });
  await page.locator(".sq-any-tile").nth(2).click();
  await expect(page.locator(".sq-any-what")).toHaveText("Could not copy");
  expect(await names(page)).not.toContain("copied");
  await expect(field(page)).toBeFocused();
});

test("an item the app refuses is asked for anew, and copied if it is still to be had", async ({
  page,
}) => {
  await openStory(page, story("found"));
  const refuseOnce = () =>
    page.evaluate(() => {
      if (window.__anyApp) window.__anyApp.refuse = "once";
    });
  await refuseOnce();
  await page.keyboard.press("Enter");
  await expect(chosen(page)).toContainText("Copied");
  expect((await names(page)).slice(-3)).toEqual(["copyPicture", "copyPicture", "copied"]);

  // Hidden by now, and the panel has not heard of it yet: it is not copied, and the panel stays.
  await openStory(page, story("found"));
  await page.evaluate(async () => {
    const test = window.__anyApp;
    const id = document.querySelector(".sq-any-tile[data-state]")?.id.slice(7);
    if (!test) return;
    test.refuse = "once";
    void test.client.call("items.hide", { ids: [id] } as never);
    document
      .querySelector(".sq-any-input")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await expect(page.locator(".sq-any-tile")).toHaveCount(8);
  expect(await names(page)).not.toContain("copied");
});

test("a note is copied as its words and a link as its address", async ({ page }) => {
  await openStory(page, story("words-among-pictures"));
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await asked(page)).at(-2)).toMatchObject(["copyText", /^Vase/]);
});

test("a press that moves hands the picture to the system and copies nothing", async ({ page }) => {
  await openStory(page, story("found"));
  const box = await page.locator(".sq-any-tile").nth(3).boundingBox();
  if (!box) throw new Error("no picture");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 4 + 8, { steps: 4 });
  await page.mouse.up();
  const [what, saves] = (await asked(page)).at(-1) ?? [];
  expect(what).toBe("dragOut");
  expect((saves as { grab: { x: number; y: number } }).grab.x).toBeCloseTo(0.5, 1);
  expect(await names(page)).not.toContain("copyPicture");
});

test("what is hidden meanwhile leaves the panel, and opening again starts anew", async ({
  page,
}) => {
  await openStory(page, story("found"));
  const id = (await page.locator(".sq-any-tile").first().getAttribute("id"))?.slice(7);
  await page.evaluate(
    (id) => window.__anyApp?.client.call("items.hide", { ids: [id] } as never),
    id,
  );
  await expect(page.locator(".sq-any-tile")).toHaveCount(8);
  await page.evaluate(() => window.__anyApp?.open());
  await expect(field(page)).toHaveValue("");
  await expect(page.getByText("Recently opened")).toBeVisible();
  await expect(page.locator(`#sq-any-${id}`)).toHaveCount(0);
});

test("the glass is as tall as what it holds", async ({ page }) => {
  const height = () => page.locator(".glass").evaluate((el) => el.clientHeight);
  await openStory(page, story("none"));
  await expect.poll(height).toBe(172);
  await field(page).fill("vase");
  await expect.poll(height).toBeGreaterThan(380);
  // The page's foot is never below the glass's.
  const foot = await page.locator(".sq-any-foot").boundingBox();
  const glass = await page.locator(".glass").boundingBox();
  expect((foot?.y ?? 0) + (foot?.height ?? 0)).toBeLessThanOrEqual(
    (glass?.y ?? 0) + (glass?.height ?? 0) + 1,
  );
});
