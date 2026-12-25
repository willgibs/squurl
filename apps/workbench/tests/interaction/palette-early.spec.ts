// What is typed right after Cmd+K, before the palette's field is there: its code comes just after the
// first screen (packages/app/src/shell/parts.ts) and is held back here, and an open menu closes first.
import { expect as baseExpect, type Page, test } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 30_000 });
const field = (page: Page) => page.getByRole("combobox", { name: /^Search items/ });

/** The first screen, with the palette's code held back until the answer is called. */
async function open(page: Page): Promise<() => void> {
  let letGo = () => {};
  const held = new Promise<void>((r) => {
    letGo = r;
  });
  await page.route(/\/Palette-[^/]*\.js/, async (route) => {
    await held;
    await route.continue();
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/iframe.html?id=app-shell--populated&viewMode=story&globals=scheme:light");
  await expect(page.locator(".sq-grid-card img").first()).toBeVisible();
  return letGo;
}

test("what is typed before the palette's code is here stands in its field, and the page takes none of it", async ({
  page,
}) => {
  const letGo = await open(page);
  // From a card, where a space would open the picture.
  await page.locator('.sq-grid [role="option"]').first().focus();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("dark modd");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("e");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  letGo();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("dark mode");
  await page.keyboard.type("!");
  await expect(field(page)).toHaveValue("dark mode!");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("Escape takes it back, and the keys are the page's again", async ({ page }) => {
  const letGo = await open(page);
  const card = page.locator('.sq-grid [role="option"]').first();
  await card.focus();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("da");
  await page.keyboard.press("Escape");
  letGo();
  await expect(card).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(field(page)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await page.keyboard.press("Meta+k");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");
});

test("Return typed as fast comes after the letters, and chooses from the answer to them", async ({
  page,
}) => {
  const letGo = await open(page);
  const card = page.locator('.sq-grid [role="option"]').first();
  await card.focus();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("settings");
  await page.keyboard.press("Enter");
  await page.keyboard.type("x");
  // Nothing was chosen on the page, or from a list that was not there.
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
  await expect(page.locator("[data-sq-modal]")).toHaveCount(0);
  letGo();
  await expect(page.locator("[data-sq-modal]")).toBeVisible();
  await expect(field(page)).toBeHidden();
  await expect(page.locator(".sq-morph[data-open]")).toHaveCount(0);
});

test("Escape does nothing on the page behind: a picture that is open stays open", async ({
  page,
}) => {
  const letGo = await open(page);
  await page.locator('.sq-grid [role="option"]').first().focus();
  await page.keyboard.press("Enter");
  const picture = page.locator(".sq-morph[data-open]");
  await expect(picture).toBeAttached();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("da ");
  await page.keyboard.press("Escape");
  letGo();
  await expect(page.locator("[data-palette]")).toBeAttached();
  await expect(field(page)).toBeHidden();
  await expect(picture).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(picture).toHaveCount(0);
});

for (const when of ["before", "while"] as const) {
  test(`nothing is lost where the palette's code comes ${when} a menu closes for it`, async ({
    page,
  }) => {
    const letGo = await open(page);
    if (when === "before") letGo();
    await page.getByRole("button", { name: "View", exact: true }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    // Both at once, as fast as a page can be told.
    await page.evaluate(() => {
      const press = (key: string, more: KeyboardEventInit = {}) =>
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }),
        );
      press("k", { metaKey: true });
      for (const letter of "dark") press(letter);
    });
    letGo();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("dark");
  });
}

test("Command-K pressed again before its code is here takes the opening back, with what was typed", async ({
  page,
}) => {
  const letGo = await open(page);
  const card = page.locator('.sq-grid [role="option"]').first();
  await card.focus();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("dark");
  await page.keyboard.press("Meta+k");
  letGo();
  // The keys are the page's again.
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
  await expect(field(page)).toBeHidden();
});
