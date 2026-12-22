// How a page is looked at for its pictures: by the settings given here and none of the Mac's own.
import type { Page } from "@playwright/test";

/**
 * Chromium takes Reduce Transparency from the Mac it runs on, and GitHub's have it on: glass is
 * opaque there. Playwright cannot set it, and what is set here replaces all it has set itself.
 */
export async function seen(
  page: Page,
  scheme: "light" | "dark",
  transparency: "reduce" | "no-preference" = "no-preference",
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: scheme },
      { name: "prefers-reduced-motion", value: "reduce" },
      { name: "prefers-reduced-transparency", value: transparency },
    ],
  });
}
