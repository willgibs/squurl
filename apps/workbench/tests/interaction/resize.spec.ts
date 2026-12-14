// Resizing the window must not raise a page error. WebKit reported "ResizeObserver loop completed
// with undelivered notifications" while this story was resized: the cause was Storybook's own
// highlight observer on <body> (see .storybook/preview.tsx), not the app's observers.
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
