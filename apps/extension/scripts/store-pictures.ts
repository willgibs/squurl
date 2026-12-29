// Makes the Chrome Web Store's pictures in headless Chromium, from built things only: the site's
// /demo (the sample library) and the extension's e2e build (its popup, from a fixture, as
// e2e/popup.e2e.ts draws it, and its wall, from what the extension reads in the page behind it).
// Writes PNG without alpha into .output/store/:
//
//   1-save-from-the-menu.png, 2-choose-pictures.png, 3-the-panel.png, 4-in-squurl.png (1280 x 800),
//   small-tile.png (440 x 280)
//
// Run after both builds; nothing it makes is committed (make them again before each upload):
//
//   pnpm --filter @squurl/site build && pnpm --filter @squurl/extension build:e2e
//   pnpm --filter @squurl/extension store-pictures
//
// Only the sample library's pictures appear, which are our own (brand/PROVENANCE.md), on pages of our
// own markup served at the site's own address; the saved page's address is an example one.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { type BrowserContext, chromium, type Page } from "@playwright/test";
import { startServer } from "../../site/scripts/serve.ts";
import type { Places } from "../src/after-save.ts";
import { extensionIdFromKey, pemBody } from "../src/build-check.ts";
import { picturesInPage } from "../src/in-page-pictures.ts";
import type { LastSave } from "../src/last-save.ts";
import { MOST_THINGS, type PagePictures, picturesOf } from "../src/page-pictures.ts";

const here = (path: string) => new URL(path, import.meta.url).pathname;
const out = here("../.output/store/");
const extensionDir = here("../.output/chrome-mv3-e2e");
const DEV_ID = extensionIdFromKey(pemBody(readFileSync(here("../dev-public-key.txt"), "utf8")));
const WIDTH = 1280;
const HEIGHT = 800;
const SITE = "journal.example.org";
const PAGE_URL = `https://${SITE}/references`;
/** The most the panel of a toolbar button may measure, which the wall takes. */
const WALL = { width: 640, height: 600 };
/** So many pictures are on the page the wall is of, without those that move or are very long. */
const ON_THE_PAGE = 32;

/** A PNG as RGB, without its alpha channel (every picture here is opaque). */
export function withoutAlpha(png: Buffer): Buffer {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (png[24] !== 8 || png[25] !== 6 || png[28] !== 0) {
    if (png[25] === 2) return png;
    throw new Error("store-pictures: expected an 8-bit RGBA PNG");
  }
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      idat.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const rgba = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? (rgba[y * stride + x - 4] ?? 0) : 0;
      const b = y > 0 ? (rgba[(y - 1) * stride + x] ?? 0) : 0;
      const c = x >= 4 && y > 0 ? (rgba[(y - 1) * stride + x - 4] ?? 0) : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const value = line[x] ?? 0;
      const predicted = [0, a, b, (a + b) >> 1, paeth][filter ?? 0] ?? 0;
      rgba[y * stride + x] = (value + predicted) & 255;
    }
  }
  const rgb = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      rgba.copy(rgb, y * (width * 3 + 1) + 1 + x * 3, y * stride + x * 4, y * stride + x * 4 + 3);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.from(png.subarray(16, 29));
  ihdr[9] = 2;
  return Buffer.concat([
    png.subarray(0, 8),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rgb, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function crc32(data: Buffer): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return ~crc >>> 0;
}

/** Serves `html` at a path of the site's own address, so its sample pictures and type load. */
async function ourPage(page: Page, origin: string, html: string, width: number, height: number) {
  const url = `${origin}/__store-picture-${Math.random().toString(36).slice(2)}`;
  await page.route(url, (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: html }),
  );
  await page.setViewportSize({ width, height });
  await page.goto(url);
  await page.waitForFunction(() =>
    [...document.images].every((i) => i.complete && i.naturalWidth > 0),
  );
}

/** The demo in its Inbox, the newest item selected; returns its sample's file and the next five. */
async function inSquurl(page: Page, origin: string): Promise<string[]> {
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.goto(`${origin}/demo`);
  const ready = () =>
    document.querySelector(".sq-shell:not([data-settling])") &&
    document.querySelectorAll("[role='option']").length > 0;
  await page.waitForFunction(ready, undefined, { timeout: 60_000 });
  await page.locator('a[aria-label^="Inbox"]').click();
  const first = page.locator("[role='option'][aria-posinset='1']");
  // The library's own grid stands until the Inbox has come, and holds far more. Pictures that belong
  // together are one card, so the Inbox may have fewer cards than its number of items.
  await page.waitForFunction(
    () => {
      const inbox = document.querySelector('a[aria-label^="Inbox"]')?.getAttribute("aria-label");
      const cards = document.querySelector("[role='option'][aria-setsize]");
      const count = Number(cards?.getAttribute("aria-setsize"));
      return count > 0 && count <= Number(inbox?.split(", ").at(-1));
    },
    undefined,
    { timeout: 30_000 },
  );
  await first.click();
  await page.waitForFunction(() =>
    document.querySelector("[role='option'][aria-posinset='1'][aria-selected='true']"),
  );
  await page.waitForFunction(() => {
    const inView = [...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight);
    return inView.every((i) => i.complete && (!i.currentSrc || i.naturalWidth > 0));
  });
  // Let the image fades and the selection's motion finish.
  await page.waitForTimeout(1500);
  return page.evaluate(() =>
    [...document.querySelectorAll("[role='option']")]
      .sort(
        (a, b) => Number(a.getAttribute("aria-posinset")) - Number(b.getAttribute("aria-posinset")),
      )
      .flatMap((o) => o.querySelector("img")?.src ?? [])
      .map((src) => new URL(src).pathname)
      .filter((path) => path.startsWith("/samples/grid/"))
      .slice(0, 6),
  );
}

/** The newest pictures of the sample library. */
function newest(): string[] {
  const { items } = JSON.parse(
    readFileSync(here("../../../packages/core-mock/src/sample/library.json"), "utf8"),
  ) as { items: { file: string; age: number; width: number; height: number; seconds?: number }[] };
  return items
    .filter(({ width, height, seconds }) => !seconds && height < 2 * width && width < 2 * height)
    .sort((a, b) => a.age - b.age)
    .slice(0, ON_THE_PAGE)
    .map(({ file }) => `/samples/grid/${file}.webp`);
}

/** Sample pictures in a plain grid, two rows of them in the window; `over` is drawn over them. */
function grid(samples: string[], over: string, columns = 3): string {
  const cells = samples.map((src) => `<figure><img src="${src}" alt=""></figure>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html, body { margin: 0; background: #fff; }
    body { width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; position: relative;
      font: 13px -apple-system, system-ui, sans-serif; }
    main { display: grid; grid-template-columns: repeat(${columns}, 1fr);
      grid-auto-rows: ${(HEIGHT - 80 - 16) / 2}px; gap: 16px; padding: 40px; }
    figure { margin: 0; overflow: hidden; border-radius: 4px; background: #eee; }
    figure img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .menu { position: absolute; left: 250px; top: 230px; padding: 5px; border-radius: 7px;
      background: rgba(242, 242, 242, 0.98); box-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.18),
      0 10px 30px rgba(0, 0, 0, 0.22); }
    .menu div { display: flex; align-items: center; gap: 8px; height: 22px; padding: 0 12px 0 8px;
      border-radius: 4px; color: #fff; background: #3b82f6; white-space: nowrap; }
    .menu img { width: 16px; height: 16px; }
    .panel { position: absolute; top: 8px; right: 12px; border-radius: 10px; overflow: hidden;
      box-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.2), 0 12px 36px rgba(0, 0, 0, 0.24); }
    .panel img { display: block; }
  </style></head><body><main>${cells}</main>${over}</body></html>`;
}

/** The popup's own page at its real size, with `kept` in the extension's store. */
async function popup(
  context: BrowserContext,
  size: { width: number; height: number },
  kept: Record<string, unknown>,
): Promise<Page> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await worker.evaluate(
    async (items: Record<string, unknown>) => {
      await chrome.storage.session.clear();
      await chrome.storage.session.set(items);
    },
    { connection: "connected", ...kept },
  );
  const page = await context.newPage();
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto(`chrome-extension://${DEV_ID}/popup.html?__squurlTestStill`);
  await page.locator("#body p, #body h1").first().waitFor();
  return page;
}

/** The wall of what a page has, three pictures chosen. */
async function wall(context: BrowserContext, found: PagePictures): Promise<Buffer> {
  const page = await popup(context, WALL, {});
  // The worker reads a page only after the person's press on the toolbar's button, which no script
  // can make: what it would answer is given here.
  await page.evaluate(
    (answer) => {
      chrome.runtime.sendMessage = (async (message: { type: string }) =>
        message.type === "pictures" ? answer : undefined) as never;
    },
    { ...found, page: { pageUrl: PAGE_URL }, title: "References" },
  );
  await page.getByRole("button", { name: "Choose Pictures…" }).click();
  const tiles = page.frameLocator("iframe").locator(".tile");
  for (const index of [0, 3, 5]) await tiles.nth(index).click();
  // No tile's name in the bar.
  await page.mouse.move(300, 20);
  await page.waitForFunction(() => {
    const inside = document.querySelector("iframe")?.contentDocument;
    const shown = [...(inside?.querySelectorAll(".tile") ?? [])].filter((tile) => {
      const { top, bottom } = tile.getBoundingClientRect();
      return bottom > 0 && top < innerHeight;
    });
    return shown.length > 0 && shown.every((tile) => tile.matches(".in"));
  });
  const shot = await page.locator("body").screenshot();
  await page.close();
  return shot;
}

/** The popup after the page behind it was saved with the picture `shot` of it, and a note was kept. */
async function panel(context: BrowserContext, shot: Buffer): Promise<Buffer> {
  const item = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
  const place = { id: "col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", name: "Still life" };
  const title = "References for spring";
  const last: LastSave = {
    id: "store-picture",
    phase: "saved",
    kind: "page",
    name: title,
    site: SITE,
    address: PAGE_URL,
    at: 0,
    retry: { info: { pageUrl: PAGE_URL }, title },
    item,
    thumb: await small(context, shot),
    after: {
      items: [item],
      place,
      note: "The paper dahlia: how the light falls into the folds.",
      said: { of: "note" },
    },
  };
  const places: Places = { list: [place] };
  const page = await popup(context, { width: 320, height: 500 }, { lastSave: last, places });
  await page.waitForFunction(() => {
    const thumb = document.querySelector<HTMLImageElement>(".th img");
    return thumb?.complete && thumb.naturalWidth > 0;
  });
  const picture = await page.locator("body").screenshot();
  await page.close();
  return picture;
}

/** A picture as small as the worker keeps one of a page, a JPEG `data:` address. */
async function small(context: BrowserContext, shot: Buffer): Promise<string> {
  const page = await context.newPage();
  const address = await page.evaluate(
    async (from) => {
      const picture = new Image();
      picture.src = from;
      await picture.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 96;
      canvas.height = Math.round((96 * picture.naturalHeight) / picture.naturalWidth);
      const g = canvas.getContext("2d");
      if (g) g.imageSmoothingQuality = "high";
      g?.drawImage(picture, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.85);
    },
    `data:image/png;base64,${shot.toString("base64")}`,
  );
  await page.close();
  return address;
}

const server = await startServer(here("../../site/dist"), 0);
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const root = mkdtempSync(join(tmpdir(), "squurl-store-pictures-"));
try {
  mkdirSync(out, { recursive: true });
  const context = await chromium.launchPersistentContext(join(root, "profile"), {
    channel: "chromium",
    colorScheme: "light",
    deviceScaleFactor: 1,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  const write = (name: string, png: Buffer) => {
    writeFileSync(join(out, name), withoutAlpha(png));
    console.log(`store-pictures: wrote .output/store/${name}`);
  };
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme: "light" });

  const samples = await inSquurl(page, origin);
  if (samples.length < 6)
    throw new Error(`store-pictures: the demo's Inbox shows ${samples.length} pictures, not six`);
  write("4-in-squurl.png", await page.screenshot());

  const icon = `/__store-icon-16.png`;
  await context.route(`${origin}${icon}`, (route) =>
    route.fulfill({ contentType: "image/png", body: readFileSync(here("../public/icon/16.png")) }),
  );
  const menu = `<div class="menu"><div><img src="${icon}" alt="">Save Image to Squurl</div></div>`;
  await ourPage(page, origin, grid(samples, menu), WIDTH, HEIGHT);
  write("1-save-from-the-menu.png", await page.screenshot());

  /** What the toolbar's button opened, over the page. */
  const opened = async (address: string, shot: Buffer) => {
    await context.route(`${origin}${address}`, (route) =>
      route.fulfill({ contentType: "image/png", body: shot }),
    );
    return `<div class="panel"><img src="${address}" alt=""></div>`;
  };

  const many = newest();
  await ourPage(page, origin, grid(many, "", 4), WIDTH, HEIGHT);
  const found = picturesOf(await page.evaluate(`(${picturesInPage})(0, ${MOST_THINGS})`));
  if (found.pictures.length !== many.length)
    throw new Error(`store-pictures: ${found.pictures.length} of ${many.length} pictures found`);
  const chosen = await opened("/__store-wall.png", await wall(context, found));
  await ourPage(page, origin, grid(many, chosen, 4), WIDTH, HEIGHT);
  write("2-choose-pictures.png", await page.screenshot());

  await ourPage(page, origin, grid(samples, ""), WIDTH, HEIGHT);
  const saved = await opened(
    "/__store-panel.png",
    await panel(context, await page.screenshot({ type: "png" })),
  );
  await ourPage(page, origin, grid(samples, saved), WIDTH, HEIGHT);
  write("3-the-panel.png", await page.screenshot());

  await page.goto(`${origin}/`);
  const look = await page.evaluate(() => {
    const h1 = getComputedStyle(document.querySelector("h1") ?? document.body);
    return {
      ground: getComputedStyle(document.body).backgroundColor,
      ink: h1.color,
      font: h1.fontFamily,
      weight: h1.fontWeight,
      tracking: h1.letterSpacing,
    };
  });
  const store = `/__store-icon-128.png`;
  await context.route(`${origin}${store}`, (route) =>
    route.fulfill({ contentType: "image/png", body: readFileSync(here("../public/icon/128.png")) }),
  );
  const tile = `<!doctype html><html><head><meta charset="utf-8"><style>
    html, body { margin: 0; }
    body { width: 440px; height: 280px; display: flex; flex-direction: column; align-items: center;
      justify-content: center; gap: 8px; background: ${look.ground}; color: ${look.ink};
      font-family: ${look.font}; font-weight: ${look.weight}; letter-spacing: ${look.tracking}; }
    img { width: 128px; height: 128px; display: block; }
    p { margin: 0; font-size: 32px; line-height: 1; }
  </style></head><body><img src="${store}" alt=""><p>Squurl</p></body></html>`;
  await ourPage(page, origin, tile, 440, 280);
  write("small-tile.png", await page.screenshot());
  await context.close();
} finally {
  server.close();
  rmSync(root, { recursive: true, force: true });
}
