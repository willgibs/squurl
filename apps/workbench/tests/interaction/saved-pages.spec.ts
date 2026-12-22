import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

// A link with a picture of its page, on the mock core (src/shell/SavedPages.stories.tsx): it is a
// picture to look at and a link to open, and without its picture it is a link as before.

test.use({ viewport: { width: 1280, height: 800 } });

const story = (name: string) => `app-saved-pages--${name}`;
const card = (page: Page, name: string | RegExp) =>
  page.locator(".sq-grid").getByRole("option", { name }).first();
const row = (page: Page, name: string) =>
  page.getByRole("menu").getByRole("menuitem", { name, exact: true });
const opened = (page: Page) =>
  page.evaluate(() =>
    (window.__hostMock?.calls ?? []).filter(([what]) => what === "openExternal").map(([, x]) => x),
  );

test.beforeEach(({ page }) =>
  page.addInitScript(() => {
    window.__useFakeHost = true;
  }),
);

test("its card is the page's picture over its title and its site, each on one line", async ({
  page,
}) => {
  await openStory(page, story("shapes"));
  for (const [name, site] of [
    ["Ondel Glassworks", "ondel.example"],
    // Taller than a card shows, wider than one shows, and a title far too long for its line.
    ["Flowers by letterbox", "petalpost.example"],
    ["Marl Architects", "marl.example"],
    [/^Forty loud lilies/, "saffronhill.example"],
  ] as const) {
    const one = card(page, name);
    await expect(one).toBeVisible();
    await expect(one).toContainText(site);
    const [box, picture] = [await one.boundingBox(), await one.locator("img").boundingBox()];
    if (!box || !picture) throw new Error(`no card for ${String(name)}`);
    // From the card's top edge, over all of its width, down to a foot of one height.
    expect(Math.abs(picture.y - box.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(picture.width - box.width)).toBeLessThanOrEqual(1);
    expect(box.height - picture.height).toBeCloseTo(50, 0);
    expect(picture.height / picture.width).toBeLessThanOrEqual(1.26);
    expect(picture.height / picture.width).toBeGreaterThanOrEqual(0.35);
  }
});

test("opened, it is its whole picture, and its address opens the page", async ({ page }) => {
  await openStory(page, story("shapes"));
  await card(page, "Flowers by letterbox").dblclick();
  const view = page.getByRole("dialog");
  await expect(view).toBeVisible();
  await expect(view).toHaveAccessibleName("Flowers by letterbox");
  const picture = page.locator(".sq-morph-image");
  await expect(picture).toBeVisible();
  // At rest it has the shape it was taken in.
  await expect
    .poll(async () => {
      const box = await picture.boundingBox();
      const [w, h] = await picture.evaluate((i: HTMLImageElement) => [
        i.naturalWidth,
        i.naturalHeight,
      ]);
      return box ? Math.abs(box.height / box.width - (h ?? 0) / (w ?? 1)) < 0.02 : false;
    })
    .toBe(true);
  // The flight's last frame cuts nothing: it stands clear of the picture and its hairline.
  await expect(picture).toHaveCSS("clip-path", "inset(-2px -2px calc(0% - 2px))");
  await expect(page.getByRole("group", { name: "Zoom" })).toBeVisible();
  const label = page.getByRole("complementary", { name: "Inspector" });
  await label.getByRole("link", { name: /petalpost\.example/ }).click();
  await expect.poll(() => opened(page)).toEqual(["https://petalpost.example/"]);
});

test("a page whose picture cannot be shown is set as the link it is", async ({ page }) => {
  await page.route(/ondel[^/]*\.jpg/, (route) =>
    route.request().resourceType() === "image" ? route.abort() : route.continue(),
  );
  await openStory(page, story("shapes"));
  await expect(card(page, "Ondel Glassworks").locator(".sq-card-words")).toContainText(
    "ondel.example",
  );
  await openStory(page, story("on-board"));
  const board = page.locator(".sq-board-host");
  // The other pages keep their pictures.
  await expect(board.locator("[data-page]").first()).toBeVisible();
  await expect(board.locator("[data-words]").filter({ hasText: "Ondel Glassworks" })).toBeVisible();
  await expect(board.locator("[data-page]").filter({ hasText: "Ondel Glassworks" })).toHaveCount(0);
});

test("Remove Picture leaves the link, and Undo brings the picture back", async ({ page }) => {
  await openStory(page, story("shapes"));
  const one = card(page, "Ondel Glassworks");
  await expect(one.locator("img")).toHaveCount(1);
  await one.click({ button: "right" });
  await row(page, "Remove Picture").click();
  await expect(one.locator("img")).toHaveCount(0);
  await expect(one).toContainText("ondel.example");
  // There is nothing left to remove.
  await one.click({ button: "right" });
  await expect(row(page, "Rename…")).toBeVisible();
  await expect(row(page, "Remove Picture")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  const toast = page.locator(FRONT_TOAST).filter({ hasText: "Removed the picture" });
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(one.locator("img")).toHaveCount(1);
});

test("only a page has a picture to remove", async ({ page }) => {
  await openStory(page, story("medium"));
  const plain = page
    .locator(".sq-grid [role='option']:has(img)")
    .filter({ hasNotText: ".example" });
  await plain.first().click({ button: "right" });
  await expect(row(page, "Rename…")).toBeVisible();
  await expect(row(page, "Remove Picture")).toHaveCount(0);
});

test("Rediscover says whose page it is, and opens it", async ({ page }) => {
  await openStory(page, story("to-rediscover"));
  await page.getByRole("link", { name: "Rediscover" }).click();
  const line = page.locator(".sq-rediscover-line");
  await expect(line).toBeVisible();
  const site = line.getByRole("link", { name: "petalpost.example" });
  // One of the day's few: the first or a later one.
  for (let i = 0; i < 8 && (await site.count()) === 0; i++) {
    const said = await line.textContent();
    await page.keyboard.press("ArrowRight");
    await expect(line).not.toHaveText(said ?? "");
  }
  await expect(line).toContainText(/petalpost\.example · From \w+ \d{4}/);
  await site.click();
  await expect.poll(() => opened(page)).toEqual(["https://petalpost.example/"]);
});
