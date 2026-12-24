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

/** Sends one command to the story's mock core, as any client would. */
const call = (page: Page, command: string, params: object) =>
  page.evaluate(
    async ([c, p]) => {
      const lib = window.__footMock?.library;
      if (!lib) throw new Error("no story library");
      const reply = (await lib.connect().handle({ v: 1, id: c, command: c, params: p })) as {
        result?: { collection?: { id: string } };
      };
      return reply.result?.collection?.id ?? null;
    },
    [command, params] as const,
  );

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
    await foot(page).getByRole("button", { name: "Restart to Update" }).dblclick();
    const restarts = () =>
      page.evaluate(
        () => (window.__hostMock?.calls ?? []).filter(([k]) => k === "restartToUpdate").length,
      );
    await expect.poll(restarts).toBe(1);
    await foot(page).getByRole("button", { name: "Later" }).click();
    await expect(page.locator(".sq-shell-update")).toHaveCount(0);
  });

  test("a reading note that appears takes its place above the update, which does not move", async ({
    page,
  }) => {
    await openStory(page, "app-rail-foot--update-and-reading");
    await page.evaluate(() => window.__footMock?.setPending(0));
    await expect(reading(page)).toHaveCount(0);
    const update = foot(page).locator(".sq-shell-update");
    const before = await update.boundingBox();
    await page.evaluate(() => window.__footMock?.setPending(1240));
    await expect(reading(page)).toBeVisible();
    await expect.poll(() => order(page)).toEqual(["reading", "update", "row", "row"]);
    expect((await update.boundingBox())?.y).toBe(before?.y);
  });

  test("the hairline follows a resize and the list's collections", async ({ page }) => {
    await openStory(page, "app-rail-foot--none");
    await expect(foot(page)).toHaveAttribute("data-edge", "");
    await page.setViewportSize({ width: 1280, height: 2400 });
    await expect(foot(page)).not.toHaveAttribute("data-edge");
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(foot(page)).toHaveAttribute("data-edge", "");

    await openStory(page, "app-rail-foot--short-list");
    await expect(foot(page)).not.toHaveAttribute("data-edge");
    const ids: (string | null)[] = [];
    for (let n = 0; n < 30; n++)
      ids.push(await call(page, "collections.create", { name: `C${n}` }));
    await expect(foot(page)).toHaveAttribute("data-edge", "");
    for (const id of ids) await call(page, "collections.delete", { id });
    await expect(foot(page)).not.toHaveAttribute("data-edge");
  });

  test("a hostile collection name leaves the measures right and ends in an ellipsis", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 900, height: 420 });
    await openStory(page, "app-rail-foot--place-and-reading");
    const name = `\u202Eevil\u202C\u200B\u2066${"Wide ".repeat(30)}\u2069\u200F`;
    await call(page, "collections.create", { name });
    const label = list(page).locator(".sq-rail-label").filter({ hasText: "evil" });
    await expect(label).toHaveCount(1);
    expect(
      await label.evaluate(
        (el) => getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth,
      ),
    ).toBe(true);
    await expect(reading(page)).toHaveAttribute("data-folded", "");
    await expect(foot(page)).toHaveAttribute("data-edge", "");
  });
});

test.describe("in the smallest window it stands in", () => {
  test.use({ viewport: { width: 900, height: 500 } });

  test("each pair of notes leaves the list three rows, folded or not", { tag: "@mac" }, async ({
    page,
  }) => {
    // With the update the list would keep under three rows, so the note folds; with the place
    // it keeps them unfolded, so it does not.
    for (const [id, folds] of [
      ["update-and-reading", true],
      ["place-and-reading", false],
    ] as const) {
      await openStory(page, `app-rail-foot--${id}`);
      await expect(reading(page)).toBeVisible();
      if (folds) await expect(reading(page)).toHaveAttribute("data-folded", "");
      else await expect(reading(page)).not.toHaveAttribute("data-folded");
      const rows = await rowsInView(page);
      test.info().annotations.push({ type: "rows in view", description: `${id}: ${rows}` });
      expect(rows).toBeGreaterThanOrEqual(3);
    }
  });
});

test.describe("shorter than the window goes", () => {
  test.use({ viewport: { width: 900, height: 420 } });

  test("the reading note folds, the list keeps its rows and reaches its last collection", {
    tag: "@mac",
  }, async ({ page }) => {
    await openStory(page, "app-rail-foot--place-and-reading");
    await expect(reading(page)).toHaveAttribute("data-folded", "");
    // The second line stays in the page for a screen reader.
    await expect(reading(page).locator(".sq-shell-reading-done")).toHaveText(/done\./);
    const rows = await rowsInView(page);
    test.info().annotations.push({ type: "rows in view", description: `900 x 420: ${rows}` });
    expect(rows).toBeGreaterThanOrEqual(2);
    await list(page).evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(list(page).locator(".sq-rail-row").last()).toBeInViewport();
    await expect(foot(page)).not.toHaveAttribute("data-edge");

    // Taller, the note unfolds; shorter again, it folds.
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(reading(page)).not.toHaveAttribute("data-folded");
    await page.setViewportSize({ width: 900, height: 420 });
    await expect(reading(page)).toHaveAttribute("data-folded", "");
  });

  test("the fold changes once across its edge and never flaps", async ({ page }) => {
    await openStory(page, "app-rail-foot--place-and-reading");
    await reading(page).evaluate((el) => {
      const w = window as unknown as { __flips: number };
      w.__flips = 0;
      new MutationObserver(() => {
        w.__flips++;
      }).observe(el, { attributes: true, attributeFilter: ["data-folded"] });
    });
    const seen: boolean[] = [];
    for (let h = 420; h <= 520; h += 2) {
      await page.setViewportSize({ width: 900, height: h });
      await page.evaluate(() => new Promise((r) => setTimeout(r, 120)));
      seen.push(await reading(page).evaluate((el) => el.hasAttribute("data-folded")));
    }
    // Folded below the edge, unfolded above it, one change on the way up.
    expect(seen[0]).toBe(true);
    expect(seen.at(-1)).toBe(false);
    expect(seen.filter((f, i) => i > 0 && f !== seen[i - 1]).length).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { __flips: number }).__flips)).toBe(1);
  });

  test("a hidden rail and a shown one fold and mark the edge afresh", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openStory(page, "app-rail-foot--place-and-reading");
    await expect(reading(page)).toHaveAttribute("data-folded", "");
    await page.getByRole("button", { name: "Hide Sidebar" }).click();
    await expect(foot(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Show Sidebar" }).click();
    await expect(reading(page)).toHaveAttribute("data-folded", "");
    await expect(foot(page)).toHaveAttribute("data-edge", "");
    expect(errors).toEqual([]);
  });
});
