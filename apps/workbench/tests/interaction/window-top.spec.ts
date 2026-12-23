import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";
import { overShell } from "../helpers/windowPress.ts";

// Which presses at the top of the window move it. The app's own script decides, over a shell that
// writes down what it is asked; that the window then moves is held by the shell's tests
// (WindowPressTests.swift).

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const root = (page: Page) => board(page).locator(".sq-board-host .sq-board");
const selected = (page: Page, n: number) =>
  expect(root(page)).toHaveAttribute("data-selected", String(n));

/** What is on top at a place, by the browser's own hit test. */
const on = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className ?? "", [x, y] as const);

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test.describe("an open board", () => {
  test("moves the window by its bare top, and by nothing else", async ({ page }) => {
    const moved = await overShell(page);
    await openStory(page, "app-boards--open-mac");
    await expect(root(page)).toBeFocused();
    await expect(root(page)).not.toHaveAttribute("data-moving");
    await page.mouse.click(640, 8);
    expect(await moved()).toBe(1);
    await page.mouse.click(30, 32);
    expect(await moved()).toBe(1);
    // Two presses there are the title bar's double click: no words are begun.
    await page.mouse.dblclick(640, 40);
    expect(await moved()).toBe(2);
    await expect(page.getByRole("textbox", { name: "Text" })).toHaveCount(0);
    // Dragged there, nothing is chosen on the board.
    await page.mouse.move(400, 8);
    await page.mouse.down();
    await page.mouse.move(900, 500, { steps: 4 });
    await expect(page.locator(".sq-board__marquee:visible")).toHaveCount(0);
    await page.mouse.up();
    expect(await moved()).toBe(1);
    await selected(page, 0);
    // Under the row the board has its press as ever.
    await page.mouse.click(8, 70);
    expect(await moved()).toBe(0);
  });

  test("keeps what stands in that row: a thing, a tool in hand, a button", async ({ page }) => {
    const moved = await overShell(page);
    await openStory(page, "app-boards--open-mac");
    await expect(root(page)).toBeFocused();
    await expect(root(page)).not.toHaveAttribute("data-moving");
    // The board is moved up until a picture stands in the row.
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 260);
    await expect(root(page)).not.toHaveAttribute("data-moving");
    const thing = await page.evaluate(() => {
      for (const el of document.querySelectorAll(".sq-board-page .sq-node--item")) {
        const r = el.getBoundingClientRect();
        const x = Math.round(r.x + r.width / 2);
        if (r.top < 20 && r.bottom > 50 && el.contains(document.elementFromPoint(x, 30))) return x;
      }
      return null;
    });
    if (thing === null) throw new Error("no picture stands in the top row");
    await page.mouse.click(thing, 30);
    expect(await moved()).toBe(0);
    await selected(page, 1);
    await page.keyboard.press("Escape");
    // With a tool in hand a press puts something down there.
    await page.keyboard.press("t");
    await page.mouse.click(500, 6);
    expect(await moved()).toBe(0);
    await expect(page.getByRole("textbox", { name: "Text" })).toBeFocused();
    await page.keyboard.press("Escape");
    await board(page).getByRole("button", { name: "Back" }).click();
    expect(await moved()).toBe(0);
    await expect(page.locator(".sq-board-page")).toHaveCount(0);
  });

  for (const rail of ["shown", "hidden"]) {
    test(`Back answers with the library's rail ${rail} under it`, async ({ page }) => {
      const moved = await overShell(page);
      await openStory(page, "app-boards--open-mac");
      if (rail === "hidden") {
        await board(page).getByRole("button", { name: "Back" }).click();
        await expect(page.locator(".sq-board-page")).toHaveCount(0);
        await page.getByRole("button", { name: "Hide Sidebar" }).click();
        await page.locator(".sq-boards-list [data-board]").first().click();
      }
      await expect(root(page)).not.toHaveAttribute("data-moving");
      await moved();
      const strip = page.locator(
        rail === "hidden"
          ? ".sq-shell-rail-hidden > .sq-shell-drag"
          : ".sq-shell-rail .sq-shell-drag",
      );
      await expect(strip).toHaveCount(1);
      const back = board(page).getByRole("button", { name: "Back" });
      const [a, b] = [await strip.boundingBox(), await back.boundingBox()];
      if (!a || !b) throw new Error("not on the page");
      // The strip lies right under the button, or this test says nothing.
      const at = { x: Math.round(b.x + 8), y: Math.round(b.y + b.height / 2) };
      expect(at.x).toBeLessThan(a.x + a.width);
      await page.mouse.click(at.x, at.y);
      expect(await moved()).toBe(0);
      await expect(page.locator(".sq-board-page")).toHaveCount(0);
      // The library is in front again, and so is its strip.
      await page.mouse.click(Math.round(a.x + 12), Math.round(a.y + a.height / 2));
      expect(await moved()).toBe(1);
    });
  }
});

test.describe("the focused view", () => {
  test("moves the window by its bare top; its buttons and its picture keep their presses", async ({
    page,
  }) => {
    const moved = await overShell(page);
    await openStory(page, "app-focused-view--focused-with-window-controls");
    const view = page.locator(".sq-morph[data-open]");
    await expect(view).toBeAttached();
    const count = page.locator(".sq-focus-count");
    await expect(count).toHaveText("5 of 5");
    // Over the rail's strip, as the board's Back is.
    await page.getByRole("button", { name: "Previous" }).first().click();
    await expect(count).toHaveText("4 of 5");
    await page.getByRole("button", { name: "Next" }).first().click();
    await expect(count).toHaveText("5 of 5");
    expect(await moved()).toBe(0);
    expect(await on(page, 500, 6)).toContain("sq-focus-stage");
    await page.mouse.click(500, 6);
    await page.mouse.dblclick(30, 40);
    expect(await moved()).toBe(3);
    // Ground anywhere else closes it.
    await expect(view).toBeAttached();
    // Larger than the window, the picture is there, and is what the hand takes.
    await page.mouse.move(500, 400);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -250);
    await page.keyboard.up("Control");
    await expect(page.locator(".sq-focus-stage")).toHaveAttribute("data-movable", "true");
    await page.mouse.click(500, 6);
    expect(await moved()).toBe(0);
  });

  test("a note's page moves it beside its words", async ({ page }) => {
    const moved = await overShell(page);
    await openStory(page, "app-focused-view-without-pictures--note");
    await expect(page.locator(".sq-focus-page")).toBeVisible();
    await page.mouse.click(400, 6);
    expect(await moved()).toBe(1);
    await expect(page.locator(".sq-focus-page")).toBeVisible();
  });
});

test("with the rail hidden, the strip at the top left moves it and the toggle does not", async ({
  page,
}) => {
  const moved = await overShell(page);
  await openStory(page, "app-rail-hidden--hidden-720");
  await page.mouse.click(40, 32);
  await page.mouse.click(138, 8);
  expect(await moved()).toBe(2);
  // The toolbar starts where the strip ends, and has its own presses.
  await page.mouse.click(400, 32);
  expect(await moved()).toBe(0);
  await page.getByRole("button", { name: "Show Sidebar" }).click();
  expect(await moved()).toBe(0);
  await expect(page.locator(".sq-shell-rail")).toBeVisible();
});
