// Round 11, board 3, w8 and w9: the picture-text caption on a card, and the search's words and
// chips in the command palette.
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const expect = baseExpect.configure({ timeout: 60_000 });

const toolbar = (page: Page) => page.locator("input[aria-label='Search this view']");
const palette = (page: Page) => page.locator(".sq-palette-layer[data-open]");
const paletteInput = (page: Page) => palette(page).locator("input");
const captioned = (page: Page) => page.locator(".sq-grid-card[aria-description]");
const matchCalls = (page: Page) =>
  page.evaluate(
    () => window.__searchPaletteMock?.calls().filter((c) => c === "items.matches").length ?? 0,
  );

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-search-palette--${story}`);
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}

test("the caption is on the card found only by its picture's text, and goes with the words", async ({
  page,
}) => {
  await open(page, "picture-text");
  await expect(captioned(page)).toHaveCount(1);
  await expect(captioned(page)).toHaveAttribute(
    "aria-description",
    /^Text in the picture: “HARBOR 26 summer festival on the quay”$/,
  );
  await expect(captioned(page).locator(".sq-card-source")).toContainText("Text in the picture:");
  // The cards found by their titles carry none.
  for (const title of ["Harbor at dusk", "Harbor lights, study"]) {
    await expect(page.getByRole("option", { name: new RegExp(title) })).not.toHaveAttribute(
      "aria-description",
      /.*/,
    );
  }
  // Cmd+K carries the words over.
  await page.keyboard.press("Meta+k");
  await expect(paletteInput(page)).toHaveValue("harbor");
  await paletteInput(page).press("Escape");
  await toolbar(page).fill("");
  await expect(captioned(page)).toHaveCount(0);
  await expect(page.locator(".sq-grid-card .sq-card-source:not(.sq-grid-caption)")).toHaveCount(0);
});

test("an answer for words that have changed is dropped", async ({ page }) => {
  await open(page, "picture-text");
  await expect(captioned(page)).toHaveCount(1);
  // The card read "quay" also gets a note, so "lighthouse" finds it by its note alone.
  await page.evaluate(async () => {
    const m = window.__searchPaletteMock;
    if (m) await m.client.call("items.update", { id: m.read[0] as never, note: "lighthouse" });
  });
  await page.evaluate(() => window.__searchPaletteMock?.hold("items.matches"));
  const before = await matchCalls(page);
  await toolbar(page).fill("quay");
  await expect.poll(() => matchCalls(page)).toBeGreaterThan(before);
  const asked = await matchCalls(page);
  await toolbar(page).fill("lighthouse");
  await expect.poll(() => matchCalls(page)).toBeGreaterThan(asked);
  await page.evaluate(() => window.__searchPaletteMock?.release("items.matches"));
  await expect(page.locator(".sq-grid-card")).toHaveCount(1);
  // Give a late answer time to land: it must not.
  await page.waitForTimeout(300);
  await expect(captioned(page)).toHaveCount(0);
});

test("the palette carries the chips over and its first row runs the search", async ({ page }) => {
  await open(page, "palette");
  await expect(paletteInput(page)).toHaveValue("");
  await expect(palette(page).getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await expect(palette(page).getByRole("button", { name: "Kind: Images. Remove" })).toHaveCount(1);
  const first = palette(page).getByRole("option").first();
  await expect(first).toHaveText(/^Show \d+ items? in the library/);
  await paletteInput(page).fill("render");
  // A typed form makes a chip here too, through the same module.
  await paletteInput(page).fill("render added:last 7");
  await expect(palette(page).getByRole("option", { name: "Last 7 days" })).toBeVisible();
  await paletteInput(page).press("Enter");
  await expect(paletteInput(page)).toHaveValue("render");
  await expect(
    palette(page).getByRole("button", { name: "Added: Last 7 days. Remove" }),
  ).toHaveCount(1);
  await expect(first).toHaveText(/^Show /);
  const shown = (await first.textContent()) ?? "";
  const n = Number(/Show ([\d,]+)/.exec(shown)?.[1]?.replace(/,/g, ""));
  await paletteInput(page).press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(toolbar(page)).toHaveValue("render");
  await expect(page.getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Added: Last 7 days. Remove" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Remove Images" })).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => window.__squurlShell?.grid?.controller?.total ?? -1))
    .toBe(n);
});

test("Clear conditions clears the chips; Escape changes nothing", async ({ page }) => {
  await open(page, "palette");
  // Backspace at the start removes the last chip, in the palette only.
  await paletteInput(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 0));
  await paletteInput(page).press("Backspace");
  await expect(palette(page).getByRole("button", { name: "Kind: Images. Remove" })).toHaveCount(0);
  await expect(palette(page).getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await paletteInput(page).fill("other words");
  await paletteInput(page).press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(toolbar(page)).toHaveValue("");
  await expect(page.getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Remove Images" })).toHaveCount(1);

  await page.keyboard.press("Meta+k");
  await expect(palette(page).getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(1);
  await paletteInput(page).fill("render");
  await palette(page).getByRole("option", { name: "Clear conditions" }).click();
  await expect(palette(page)).toHaveCount(0);
  await expect(toolbar(page)).toHaveValue("render");
  await expect(page.getByRole("button", { name: "Tag: poster. Remove" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Images" })).toHaveCount(0);
  await page.keyboard.press("Meta+k");
  await expect(palette(page).getByRole("option", { name: "Clear conditions" })).toHaveCount(0);
});
