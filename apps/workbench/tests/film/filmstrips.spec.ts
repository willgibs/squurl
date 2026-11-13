import { test } from "@playwright/test";
import { captureFilmstrip } from "../helpers/filmstrip.ts";
import { openStory } from "../helpers/story.ts";

// Register a story with motion here: its id and the action that starts the motion.
// Output: .ui-out/filmstrips/<story-id>--<scheme>--strip.png (plus one PNG per frame).
const films = [
  {
    story: "examples-disclosure--closed",
    trigger: (page: import("@playwright/test").Page) =>
      page.getByRole("button", { name: "Details" }).click(),
  },
];

for (const film of films) {
  for (const scheme of ["light", "dark"] as const) {
    test(`filmstrip ${film.story} ${scheme}`, async ({ page }) => {
      await openStory(page, film.story, scheme);
      await captureFilmstrip(page, {
        trigger: () => film.trigger(page),
        dark: scheme === "dark",
        save: { dir: ".ui-out/filmstrips", name: `${film.story}--${scheme}` },
      });
    });
  }
}
