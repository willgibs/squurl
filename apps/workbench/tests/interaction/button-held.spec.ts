import { expect, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A page clicks a button again each time a held Return repeats; a Mac presses it once.
for (const [story, what] of [
  ["ui-button--states", "a button"],
  ["ui-button--icon-buttons", "an icon button"],
] as const) {
  test(`${what} is pressed once however long Return or Space is held, and again after`, async ({
    page,
  }) => {
    await openStory(page, story);
    const button = page.locator("#storybook-root button:enabled").first();
    const presses = await button.evaluateHandle((el) => {
      const seen = { clicks: 0 };
      el.addEventListener("click", () => seen.clicks++);
      return seen;
    });
    await button.focus();
    let expected = 0;
    for (const key of ["Enter", " ", "Enter"]) {
      for (let i = 0; i < 4; i++) await page.keyboard.down(key);
      await page.keyboard.up(key);
      expected++;
      expect(await presses.evaluate((seen) => seen.clicks)).toBe(expected);
    }
  });
}
