import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The notes at the rail's foot (lane RS1): their order, the hairline over the list, and the
// reading note's one-line form at the window's smallest height.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const list = (page: Page) => page.locator(".sq-shell-rail-list");
const foot = (page: Page) => page.locator(".sq-shell-rail-foot");
const reading = (page: Page) => foot(page).locator(".sq-shell-reading");

/** The foot's children, top to bottom, by the first class that names them. */
const order = (page: Page) =>
  foot(page)
    .locator("> *")
    .evaluateAll((els) =>
      els.map((e) =>
        e.classList.contains("sq-shell-reading")
          ? "reading"
          : e.classList.contains("sq-shell-update")
            ? "update"
            : e.classList.contains("sq-shell-place")
              ? "place"
              : "row",
      ),
    );

/** Rows of the list fully inside its visible box, the list scrolled into its middle (the views
 * and the "Collections" title sit at its top). */
const rowsInView = (page: Page) =>
  list(page).evaluate((el) => {
    el.scrollTop = 300;
    const box = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll(".sq-rail-row")).filter((r) => {
      const b = r.getBoundingClientRect();
      return b.top >= box.top - 1 && b.bottom <= box.bottom + 1;
    }).length;
  });

test.describe("at the default size", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the reading note sits above the one that stays, above Hidden and Trash", async ({
    page,
  }) => {
    await openStory(page, "app-rail-foot--update-and-reading");
    await expect.poll(() => order(page)).toEqual(["reading", "update", "row", "row"]);
    await openStory(page, "app-rail-foot--place-and-reading");
    await expect.poll(() => order(page)).toEqual(["reading", "place", "row", "row"]);
    await openStory(page, "app-rail-foot--all-three");
    await expect.poll(() => order(page)).toEqual(["reading", "place", "update", "row", "row"]);
    await openStory(page, "app-rail-foot--none");
    await expect.poll(() => order(page)).toEqual(["row", "row"]);
  });

  test("the hairline shows while the list runs on below, and goes at its end", async ({ page }) => {
    await openStory(page, "app-rail-foot--none");
    await expect(foot(page)).toHaveAttribute("data-edge", "");
    await list(page).evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(foot(page)).not.toHaveAttribute("data-edge");
    await list(page).evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect(foot(page)).toHaveAttribute("data-edge", "");
  });

  test("a short list has no hairline", async ({ page }) => {
    await openStory(page, "app-rail-foot--short-list");
    await expect(reading(page)).toBeVisible();
    await expect(foot(page)).not.toHaveAttribute("data-edge");
  });

  test("the update note's buttons act once on a double click, in their place under reading", async ({
    page,
  }) => {
    await openStory(page, "app-rail-foot--update-and-reading");
    await foot(page).getByRole("button", { name: "Restart to update" }).dblclick();
    const restarts = () =>
      page.evaluate(
        () => (window.__hostMock?.calls ?? []).filter(([k]) => k === "restartToUpdate").length,
      );
    await expect.poll(restarts).toBe(1);
    await foot(page).getByRole("button", { name: "Later" }).click();
    await expect(page.locator(".sq-shell-update")).toHaveCount(0);
  });
});

test.describe("at the window's smallest size", () => {
  test.use({ viewport: { width: 720, height: 500 } });

  test("each pair of notes leaves the list three rows, folded or not", async ({ page }) => {
    for (const id of ["update-and-reading", "place-and-reading"]) {
      await openStory(page, `app-rail-foot--${id}`);
      await expect(reading(page)).toBeVisible();
      expect(await rowsInView(page)).toBeGreaterThanOrEqual(3);
    }
  });
});

test.describe("shorter than the window goes", () => {
  test.use({ viewport: { width: 640, height: 420 } });

  test("the reading note folds, the list keeps its rows and reaches its last collection", async ({
    page,
  }) => {
    await openStory(page, "app-rail-foot--place-and-reading");
    await expect(reading(page)).toHaveAttribute("data-folded", "");
    // The second line stays in the page for a screen reader.
    await expect(reading(page).locator(".sq-shell-reading-done")).toHaveText(/done\./);
    expect(await rowsInView(page)).toBeGreaterThanOrEqual(2);
    await list(page).evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(list(page).locator(".sq-rail-row").last()).toBeInViewport();
    await expect(foot(page)).not.toHaveAttribute("data-edge");

    // Taller, the note unfolds; shorter again, it folds.
    await page.setViewportSize({ width: 640, height: 800 });
    await expect(reading(page)).not.toHaveAttribute("data-folded");
    await page.setViewportSize({ width: 640, height: 420 });
    await expect(reading(page)).toHaveAttribute("data-folded", "");
  });
});
