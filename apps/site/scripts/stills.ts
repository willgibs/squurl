// Writes the stills under the home page's live app: the demo's first frame, with small cards as the
// page shows it, light and dark, as WebP in src/static/still/. One is the size of the window (1260 x
// 720) at 1x and 2x; one is for a phone, which never loads the app: a smaller window, whose
// sidebar folds by itself, at 2x. Run after a build, and again whenever the app's first frame changes:
//
//   pnpm --filter @squurl/site build && node apps/site/scripts/stills.ts
//
// And the two of everything at once, as the page's own script draws it (client/home/wall.ts): one for
// a phone, and one for a browser without a script or without WebGL. `stills.ts wall` makes only those,
// which is needed when the sample set or the wall's layout changes.
//
// It also writes the picture behind "Save these steps as a picture" on /download: the three
// first-open steps as the page draws them, light, at 2x, as PNG in src/static/first-open/. Run it
// again whenever the steps change (`node apps/site/scripts/stills.ts steps` makes only that one).
//
// `node apps/site/scripts/stills.ts readme` makes only the README's two pictures, light, at 1x, in
// docs/pictures/: a picture open with its Inspector, and a search for a color.
//
// Playwright's Chromium takes the picture and encodes the WebP (canvas): no other
// tool is needed. The pictures are our own app drawing the sample library, whose pictures are ours
// too (brand/PROVENANCE.md). `just samples` makes them all again for a new set.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "@playwright/test";
import samples from "@squurl/core-mock/sample-library" with { type: "json" };
import { PICKS } from "../../../brand/samples/picks.ts";

const site = fileURLToPath(new URL("../", import.meta.url));
const out = join(site, "src/static/still");
const PORT = 4399;
/** What the page asks the demo for (`data-demo` in src/content/home.tsx). */
const DEMO = "/demo?cards=small";
const MAC = { width: 1260, height: 720 };
const PHONE = { width: 640, height: 560 };
/** Everything at once: the room it is given on the page, and how fine it is drawn. */
const WALLS = [
  { name: "everything", width: 1600, height: 1000, density: 1, quality: 0.74 },
  { name: "everything-phone", width: 390, height: 680, density: 2, quality: 0.66 },
];
/** Under apps/site; the page links it as STEPS_PICTURE (src/content/download.tsx). */
export const STEPS_PICTURE_FILE = "src/static/first-open/opening-squurl-the-first-time.png";

const server = spawn(process.execPath, ["scripts/serve.ts", "dist", "--port", String(PORT)], {
  cwd: site,
  stdio: "ignore",
});
/** Encodes a PNG as WebP in a blank page (the demo's CSP rightly refuses data: images). */
async function webp(page: Page, png: Buffer, quality = 0.8): Promise<Buffer> {
  const encoded = await page.evaluate(
    async ([data, quality]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
      canvas.getContext("2d")?.drawImage(img, 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/webp", quality });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
    [png.toString("base64"), quality] as const,
  );
  return Buffer.from(encoded, "base64");
}

/** Points of the page's ground around the steps strip in its saved picture, on every side. */
const STEPS_MARGIN = 24;

/** The steps strip of the built /download at 1440 wide, light, 2x, on the page's ground. */
async function steps(page: Page, blank: Page): Promise<void> {
  await page.goto(`http://127.0.0.1:${PORT}/download`);
  const strip = await page.locator(".fo-steps").screenshot();
  // The ground is the page's, which the body lets through.
  const ground = await page.evaluate(
    () => getComputedStyle(document.documentElement).backgroundColor,
  );
  const framed = await blank.evaluate(
    async ([data, color, margin]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const m = margin * 2;
      const canvas = new OffscreenCanvas(img.naturalWidth + 2 * m, img.naturalHeight + 2 * m);
      const g = canvas.getContext("2d");
      if (!g) throw new Error("no 2d context");
      g.fillStyle = color;
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, m, m);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
    [strip.toString("base64"), ground, STEPS_MARGIN] as const,
  );
  writeFileSync(join(site, STEPS_PICTURE_FILE), Buffer.from(framed, "base64"));
  console.log(`wrote ${STEPS_PICTURE_FILE}`);
}

/** The demo, with every picture in view drawn. */
async function library(page: Page, address = "/demo"): Promise<void> {
  await page.goto(`http://127.0.0.1:${PORT}${address}`);
  await page.waitForFunction(
    () =>
      document.querySelector(".sq-shell:not([data-settling])") &&
      document.querySelectorAll("[role='option']").length > 0,
    undefined,
    { timeout: 60_000 },
  );
  await settled(page);
}

/** Every image in view has loaded and decoded (lazy ones below the fold are not in the picture),
 * and the fades the app plays on first load are over. */
async function settled(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const inView = [...document.images].filter(
        (i) => i.getBoundingClientRect().top < innerHeight,
      );
      return (
        inView.some((i) => i.src.includes("/samples/grid/")) &&
        inView.every((i) => i.complete && (!i.currentSrc || i.naturalWidth > 0))
      );
    },
    undefined,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(1500);
}

/** The README's pictures. */
async function readme(page: Page, encoder: Page): Promise<void> {
  const folder = join(site, "../../docs/pictures");
  mkdirSync(folder, { recursive: true });
  const save = async (name: string) => {
    writeFileSync(join(folder, name), await webp(encoder, await page.screenshot()));
    console.log(`wrote docs/pictures/${name}`);
  };
  await library(page);
  // The one picks.ts names; the first in the grid when the set has it no more.
  const open = samples.items.find((i) => i.file === PICKS.readme.open) ?? samples.items.at(-1);
  await page
    .getByRole("option", { name: open?.title ?? "" })
    .first()
    .dblclick();
  await page.waitForTimeout(1500);
  // The controls fade once the pointer has rested, and the picture is alone with its Inspector.
  await page.mouse.move(8, 8);
  await page.waitForTimeout(3000);
  await save("item.webp");

  await library(page);
  await page.keyboard.press("Meta+f");
  await page.waitForTimeout(500);
  const color = PICKS.readme.color.slice(1).toLowerCase();
  await page.keyboard.type(`color:${color}`, { delay: 40 });
  // The list under the field offers the color; Enter takes it, and it becomes a chip.
  await page.waitForTimeout(700);
  await page.keyboard.press("Enter");
  await page.getByText(`Color ${color.toUpperCase()}`).first().waitFor();
  // Leave the field, so its ring goes.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(1000);
  await settled(page);
  await save("color.webp");
}

/** The wall of the built home page, finished, in a room of its own. */
async function everything(browser: Browser, encoder: Page): Promise<void> {
  for (const { name, width, height, density, quality } of WALLS) {
    const context = await browser.newContext({
      // The page draws none in a phone's window: this one is wide, and the room in it is not.
      viewport: { width: Math.max(width, 1000), height: 1000 },
      deviceScaleFactor: density,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.route("**/*.css", async (route) => {
      const answer = await route.fetch();
      const room = `.wall .all{width:${width}px;height:${height}px}.orders{display:none}`;
      await route.fulfill({ response: answer, body: (await answer.text()) + room });
    });
    await page.goto(`http://127.0.0.1:${PORT}/`);
    const field = page.locator("#wall .all");
    await field.scrollIntoViewIfNeeded();
    await page.locator(`#wall canvas[data-pictures="${samples.items.length}"]`).waitFor();
    await page.waitForTimeout(800);
    writeFileSync(
      join(out, `${name}.webp`),
      await webp(encoder, await field.screenshot(), quality),
    );
    console.log(`wrote src/static/still/${name}.webp`);
    await context.close();
  }
}

const only = process.argv[2];
try {
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  if (only === "readme") {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: "light",
    });
    await readme(await context.newPage(), await browser.newPage());
    await context.close();
  } else if (only !== "hero" && only !== "wall") {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: "light",
    });
    const blank = await browser.newPage();
    await steps(await context.newPage(), blank);
    await blank.close();
    await context.close();
  }
  const encoder = await browser.newPage();
  if (only === undefined || only === "wall") await everything(browser, encoder);
  for (const scheme of only === undefined || only === "hero" ? (["light", "dark"] as const) : []) {
    for (const [name, viewport, deviceScaleFactor] of [
      [`mac-${scheme}`, MAC, 1],
      [`mac-${scheme}-2x`, MAC, 2],
      [`phone-${scheme}`, PHONE, 2],
    ] as const) {
      const context = await browser.newContext({
        viewport,
        deviceScaleFactor,
        colorScheme: scheme,
      });
      const page = await context.newPage();
      await library(page, DEMO);
      // Off every control, so that none is drawn as pointed at.
      await page.mouse.move(4, viewport.height - 4);
      await settled(page);
      // Drawn at half its size a picture hides what the encoder leaves out, and the still is the
      // first thing a slow line has to bring.
      const quality = deviceScaleFactor === 2 ? 0.6 : 0.8;
      const still = await webp(encoder, await page.screenshot(), quality);
      writeFileSync(join(out, `${name}.webp`), still);
      console.log(`wrote src/static/still/${name}.webp`);
      await context.close();
    }
  }
  await browser.close();
} finally {
  server.kill();
}
