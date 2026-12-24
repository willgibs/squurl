import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The strip of By Color where the system always shows its scroll bars, as macOS does with a mouse.
// Playwright starts Chromium with every bar hidden, so this file starts it without that.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

const strip = (page: Page) => page.getByRole("slider", { name: "Color" });
const opacity = (page: Page, part: "ribbon" | "handle" | "track") =>
  expect.poll(() =>
    page
      .locator(`.sq-color-strip > .sq-color-strip-${part}`)
      .evaluate((e) => getComputedStyle(e).opacity),
  );
async function choose(page: Page, name: string): Promise<void> {
  const view = page.getByRole("button", { name: "View", exact: true });
  await view.click();
  await page
    .locator(".sq-shell-view-menu")
    .getByRole("menuitemradio", { name, exact: true })
    .click();
  await expect(view).toHaveAttribute("aria-expanded", "false");
}

test("where the system always shows its bars it is always there, and no card moves", async ({
  page,
}) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = ":where(*)::-webkit-scrollbar { width: 15px; }";
      document.head.prepend(style);
    });
  });
  await openStory(page, "app-by-color--newest");
  const width = () => page.evaluate(() => window.__squurlShell?.grid?.controller.layout.width);
  const before = await width();
  await choose(page, "By Color");
  await expect(strip(page)).toHaveAttribute("data-always", "");
  expect(await width()).toBe(before);
  await page.mouse.move(400, 400);
  await opacity(page, "handle").toBe("1");
  await opacity(page, "track").toBe("1");
  await opacity(page, "ribbon").toBe("0");
  await choose(page, "Newest First");
  expect(await width()).toBe(before);
});
