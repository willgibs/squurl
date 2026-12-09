// Draws the disk image's window picture (round 18, R18-2 option B) from the tokens' own CSS:
// 660 by 344 points (the window below its 28-point title bar), at 1x and 2x, as
// scripts/release/background.png and background@2x.png, which dmgbuild merges into one picture.
// Finder draws the two icons and their names on it; the picture holds the arrow and the line.
// Playwright's headless Chromium takes the pictures; no window is shown. Run it again whenever the
// tokens or the line change:  node scripts/release/background.ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = fileURLToPath(new URL("./", import.meta.url));
const tokens = readFileSync(
  fileURLToPath(new URL("../../packages/tokens/src/tokens.css", import.meta.url)),
  "utf8",
);

export const LINE =
  "Drag Squurl to Applications. The first time you open it, macOS asks you to allow it once.";

const page = `<!doctype html><html><head><meta charset="utf-8"><style>${tokens}
html, body { margin: 0; width: 660px; height: 344px; overflow: hidden; background: var(--sq-ref-grey-50); }
svg { position: absolute; left: 255px; top: 132px; }
p { position: absolute; left: 0; right: 0; top: 285px; margin: 0; text-align: center;
    font: var(--sq-type-ui); color: var(--sq-ref-grey-650); }
</style></head><body>
<svg width="144" height="24" viewBox="0 0 144 24" fill="none" stroke-width="2.5"
  stroke-linecap="round" stroke-linejoin="round" style="stroke: var(--sq-ref-grey-500)">
  <path d="M4 12h136M128 4l12 8-12 8"/></svg>
<p>${LINE}</p></body></html>`;

const browser = await chromium.launch();
try {
  for (const [scale, name] of [
    [1, "background.png"],
    [2, "background@2x.png"],
  ] as const) {
    const context = await browser.newContext({
      viewport: { width: 660, height: 344 },
      deviceScaleFactor: scale,
    });
    const tab = await context.newPage();
    await tab.setContent(page);
    await tab.evaluate(() => document.fonts.ready);
    await tab.screenshot({ path: `${here}${name}` });
    await context.close();
  }
} finally {
  await browser.close();
}
