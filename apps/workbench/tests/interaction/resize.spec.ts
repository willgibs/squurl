// Resizing the window must not raise a page error. WebKit reports "ResizeObserver loop completed with
// undelivered notifications" when a box high up in the page comes, or changes, while the sizes of
// deeper ones are being told. Storybook's own highlight observer on <body> did it
// (.storybook/preview.tsx), and so did a tooltip that came as the Inspector went, a page that was drawn
// in the same frame, and a part of the Inspector that had left it and was still watched.
import { expect, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

test("resizing the populated shell across widths, down to the 720 px minimum, raises no page error", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1400, height: 800 });
  await openStory(page, "app-shell--populated");
  const widths: number[] = [];
  for (let w = 1400; w >= 720; w -= 20) widths.push(w);
  for (let w = 740; w <= 1400; w += 20) widths.push(w);
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: 800 });
    // Two frames: what an observer changed is observed, and any error raised.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
  }
  expect(errors).toEqual([]);
});

test("a tooltip that comes as the Inspector goes, with the note being written in it, raises no page error", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 900, height: 800 });
  await openStory(page, "app-inspector--note-writing");
  await page.getByRole("textbox", { name: "Note" }).focus();
  // The focus was inside, so it goes to the button that brings the Inspector back.
  await page.setViewportSize({ width: 760, height: 800 });
  await expect(page.getByRole("button", { name: "Show Inspector" })).toBeFocused();
  await expect(page.locator(".sq-layer-tooltip")).toContainText("Show Inspector");
  await page.setViewportSize({ width: 620, height: 800 });
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.locator(".sq-layer-tooltip")).toContainText("Hide Inspector");
  expect(errors).toEqual([]);
});

test("a page chosen in the menu bar as a size is told raises no page error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openStory(page, "app-rail-hidden--shown-720");
  const grid = page.locator(".sq-shell-grid");
  await expect(grid).toBeVisible();
  for (const command of ["mode.collections", "mode.boards"]) {
    // Before the frame's sizes are told: what the grid sets by its new width is drawn at once then,
    // and the page that was asked for with it.
    await page.evaluate(
      (command) =>
        new Promise((done) =>
          requestAnimationFrame(() => {
            const grid = document.querySelector<HTMLElement>(".sq-shell-grid");
            if (grid) grid.style.width = `${grid.offsetWidth - 40}px`;
            window.__menuMock?.choose(command);
            setTimeout(done);
          }),
        ),
      command,
    );
    await expect(grid, command).toHaveCount(0);
    await page.evaluate(() => window.__menuMock?.choose("mode.library"));
    await expect(grid).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("a part that leaves the Inspector as the picture opens raises no page error", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Nothing here is alike, so More Like This is there at first and then goes.
  for (let i = 0; i < 3; i++) {
    await openStory(page, "app-inspector--image");
    await expect(page.locator(".sq-shell-inspector-body > .sq-shell-details")).toBeVisible();
    await expect(page.locator(".sq-shell-inspector-body > .sq-shell-similar")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

for (const what of ["comes to", "grows in"] as const) {
  test(`a line that ${what} what fades at its ends, as a size is told, raises no page error`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openStory(page, "app-inspector--image");
    await expect(page.locator(".sq-shell-inspector-body > .sq-shell-details")).toBeVisible();
    await page.evaluate(async (what) => {
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      // Deeper than any line, and out of the page's own size, or the page would be told before it.
      const deep = Array.from({ length: 30 }, () => document.createElement("div"));
      deep.reduce((outer, inner) => outer.appendChild(inner) && inner, document.body);
      const [root, box] = [deep.at(0), deep.at(-1)] as [HTMLElement, HTMLElement];
      root.style.cssText = "position:fixed;top:0;left:0;width:9px";
      await frame();
      box.style.height = "1px";
      await new Promise<void>((done) => {
        new ResizeObserver(() => {
          const line = document.createElement("p");
          line.style.height = "40px";
          const body = document.querySelector(".sq-shell-inspector-body");
          (what === "comes to" ? body : body?.querySelector(".sq-shell-details"))?.append(line);
          done();
        }).observe(box);
      });
      await frame();
      await frame();
    }, what);
    expect(errors).toEqual([]);
  });
}
