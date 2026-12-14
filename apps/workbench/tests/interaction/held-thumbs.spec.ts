import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A card shows its own color until its picture loads, then the picture over it (view.grid). The
// story's cards ask for their pictures under Storybook's own origin; the test holds each answer.

test.describe.configure({ timeout: 120_000 });

/** A 2 x 2 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==",
  "base64",
);

const card = (page: Page, idx: number) =>
  page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);

/** Each card's record color as the browser writes a computed one. */
const recordColors = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return [...Array(ctl?.rows.count ?? 0).keys()].map((i) => {
      const c = ctl?.record(i)?.color;
      if (c == null) return null;
      return `rgb(${(c >> 16) & 255}, ${(c >> 8) & 255}, ${c & 255})`;
    });
  });

test("each card shows its record's color while its picture is held, then the picture over it", async ({
  page,
}) => {
  const held: (() => Promise<void>)[] = [];
  await page.route("**/held-thumbs/**", (route) => {
    held.push(() => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  });
  await openStory(page, "app-held-thumbnails--held");
  await expect(page.locator(".sq-shell-grid [role='option']")).toHaveCount(6);
  await expect.poll(() => held.length).toBe(6);
  await expect.poll(async () => (await recordColors(page)).length).toBe(6);
  const colors = await recordColors(page);
  expect(colors.every((c) => c !== null)).toBe(true);
  for (const [i, color] of colors.entries()) {
    await expect(card(page, i)).toHaveCSS("background-color", color ?? "");
    await expect(card(page, i).locator("img")).not.toHaveAttribute("data-loaded");
    await expect(card(page, i).locator("img")).toHaveCSS("opacity", "0");
  }
  for (const answer of held.splice(0)) await answer();
  for (const [i, color] of colors.entries()) {
    await expect(card(page, i).locator("img")).toHaveAttribute("data-loaded", "");
    await expect(card(page, i).locator("img")).toHaveCSS("opacity", "1");
    await expect(card(page, i)).toHaveCSS("background-color", color ?? "");
  }
});
