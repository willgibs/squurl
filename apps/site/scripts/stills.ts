// Writes the hero window's still: the live demo's first frame at the window's own size (1232 x
// 760), light and dark, at 1x and 2x, as WebP in src/static/still/. Run after a build, and again
// whenever the app's first frame changes (the still must match it):
//
//   pnpm --filter @squurl/site build && node apps/site/scripts/stills.ts
//
// Needs `cwebp` (Homebrew `webp`). The pictures are our own app drawing our own generated sample
// art; brand/PROVENANCE.md has a line for each.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const site = fileURLToPath(new URL("../", import.meta.url));
const out = join(site, "src/static/still");
const PORT = 4399;
const WIDTH = 1232;
const HEIGHT = 760;

const server = spawn(process.execPath, ["scripts/serve.ts", "dist", "--port", String(PORT)], {
  cwd: site,
  stdio: "ignore",
});
const tmp = mkdtempSync(join(tmpdir(), "squurl-stills-"));
try {
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  for (const scheme of ["light", "dark"] as const) {
    for (const scale of [1, 2]) {
      const context = await browser.newContext({
        viewport: { width: WIDTH, height: HEIGHT },
        deviceScaleFactor: scale,
        colorScheme: scheme,
      });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${PORT}/demo?scheme=${scheme}`);
      await page.waitForFunction(
        () =>
          document.querySelector(".sq-shell:not([data-settling])") &&
          document.querySelectorAll("[role='option']").length > 0,
        undefined,
        { timeout: 60_000 },
      );
      // Every image in view has loaded (lazy ones below the fold are not in the picture).
      await page.waitForFunction(() =>
        [...document.images]
          .filter((i) => i.getBoundingClientRect().top < innerHeight)
          .every((i) => i.complete),
      );
      // Let the image fades the app plays on first load finish.
      await page.waitForTimeout(1500);
      const png = join(tmp, `${scheme}-${scale}.png`);
      await page.screenshot({ path: png });
      const name = `hero-${scheme}${scale === 2 ? "@2x" : ""}.webp`;
      execFileSync("cwebp", ["-quiet", "-q", "78", "-m", "6", png, "-o", join(out, name)]);
      console.log(`wrote src/static/still/${name}`);
      await context.close();
    }
  }
  await browser.close();
} finally {
  server.kill();
  rmSync(tmp, { recursive: true, force: true });
}
