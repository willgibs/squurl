import { expect, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// FX4 decision 4: a name nothing is left of after cleaning reads "Unnamed browser" or "Unnamed
// folder" everywhere the row shows its name (the title and its tooltip, the switch's label, the
// never-connected line, the row menu's label). The browser's tile keeps "?".

test("a browser named only by invisible characters reads Unnamed browser in its row", async ({
  page,
}) => {
  await openStory(page, "app-settings--browser-unnamed");
  const title = page.locator(".sq-browser-name-text", { hasText: "Unnamed browser" });
  await expect(title).toHaveCount(1);
  await expect(title).toHaveAttribute("title", "Unnamed browser");
  await expect(page.getByRole("switch", { name: "Unnamed browser, extension" })).toHaveCount(1);
  await expect(
    page.getByText("Off · the extension has never connected from Unnamed browser"),
  ).toHaveCount(1);
});

test("a folder named only by invisible characters reads Unnamed folder in its row", async ({
  page,
}) => {
  await openStory(page, "app-settings--capture-unnamed");
  const title = page.locator(".sq-capture-name", { hasText: "Unnamed folder" });
  await expect(title).toHaveCount(1);
  await expect(title).toHaveAttribute("title", "Unnamed folder");
  await expect(page.getByRole("button", { name: "More for Unnamed folder" })).toHaveCount(1);
});
