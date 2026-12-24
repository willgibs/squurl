// Capture Whole Page in Playwright's Chromium: a real press in the panel over pages made for it, the
// joined picture as the native host receives it (a stub, on this run's own profile), compared with a
// picture of the whole page that the browser takes itself. With `SQUURL_WHOLE_PAGE_OUT` set to a
// folder, both are written there to be looked at.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BrowserContext,
  type CDPSession,
  chromium,
  expect,
  type Page,
  test,
  type Worker,
} from "@playwright/test";
import { extensionIdFromKey, pemBody } from "../src/build-check.ts";
import { PAGES } from "./whole-pages.ts";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(here, "../.output/chrome-mv3-e2e");
const DEV_ID = extensionIdFromKey(
  pemBody(readFileSync(resolve(here, "../dev-public-key.txt"), "utf8")),
);
const OUT = process.env["SQUURL_WHOLE_PAGE_OUT"];

/** A stub of SquurlNativeHost: keeps the last request and says that it was added. */
const STUB = (node: string) => `#!${node}
const fs = require("fs"), path = require("path");
let parts = [], have = 0;
process.stdin.on("data", (chunk) => {
  parts.push(chunk); have += chunk.length;
  if (have < 4) return;
  const all = Buffer.concat(parts); parts = [all];
  if (all.length < 4 + all.readUInt32LE(0)) return;
  const msg = JSON.parse(all.subarray(4).toString("utf8"));
  if (msg.command) {
    fs.writeFileSync(path.join(__dirname, "last.json"), JSON.stringify(msg));
    fs.appendFileSync(path.join(__dirname, "count"), "x");
  }
  const answer = Buffer.from(JSON.stringify(msg.host === "status"
    ? { host: "status", app: "running", paired: true, spooled: 0 }
    : { status: "ok", id: msg.id, result: { outcomes: [{ status: "added", index: 0, id: "itm_01JD3V0000000000000000000A" }] } }));
  const head = Buffer.alloc(4); head.writeUInt32LE(answer.length, 0);
  process.stdout.write(Buffer.concat([head, answer]));
});
`;

let root: string;
let server: Server;
let origin: string;
let context: BrowserContext;
let worker: Worker;
let cdp: CDPSession;

async function launch(scale: number, { bars = false } = {}): Promise<void> {
  const profile = join(root, `profile-${scale}`);
  mkdirSync(join(profile, "NativeMessagingHosts"), { recursive: true });
  writeFileSync(
    join(profile, "NativeMessagingHosts", "com.squurl.host.json"),
    JSON.stringify({
      name: "com.squurl.host",
      description: "Squurl test host",
      path: join(root, "host", "stub-host"),
      type: "stdio",
      allowed_origins: [`chrome-extension://${DEV_ID}/`],
    }),
  );
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    // The window's own view: an emulated one is not what Chrome takes its picture of.
    viewport: null,
    ...(bars && { ignoreDefaultArgs: ["--hide-scrollbars"] }),
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      "--enable-unsafe-extension-debugging",
      `--force-device-scale-factor=${scale}`,
      "--window-size=1000,787",
    ],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  cdp = (await context.browser()?.newBrowserCDPSession()) as CDPSession;
}

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "squurl-ext-whole-"));
  mkdirSync(join(root, "host"));
  writeFileSync(join(root, "host", "stub-host"), STUB(process.execPath));
  chmodSync(join(root, "host", "stub-host"), 0o755);
  writeFileSync(join(root, "host", "count"), "");
  if (OUT !== undefined) mkdirSync(OUT, { recursive: true });
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const page = PAGES[url.pathname.slice(1)];
    if (page === undefined) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader(
      "content-type",
      url.pathname.endsWith(".svg") ? "image/svg+xml" : "text/html",
    );
    setTimeout(() => response.end(page), url.pathname.endsWith(".svg") ? 250 : 0);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  server?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

type Target = { type: string; url: string; targetId: string };
const targets = async () =>
  ((await cdp.send("Target.getTargets", { filter: [{}] })) as { targetInfos: Target[] })
    .targetInfos;

/** The panel over the page, opened by Chrome's own action, and pressed as a person presses it: only
 * that lets the extension ask for its permission. */
class Panel {
  private next = 1;
  private readonly waiting = new Map<number, (answer: Record<string, unknown>) => void>();
  private constructor(private readonly sessionId: string) {
    cdp.on("Target.receivedMessageFromTarget", (event) => {
      if (event.sessionId !== sessionId) return;
      const { id, result, error } = JSON.parse(event.message);
      this.waiting.get(id)?.(result ?? error);
    });
  }

  static async open(url: string): Promise<Panel> {
    const tab = (await targets()).find((t) => t.type === "tab" && t.url === url);
    if (tab === undefined) throw new Error("the page's tab is not open");
    const send = cdp.send.bind(cdp) as unknown as (m: string, p: object) => Promise<unknown>;
    await send("Extensions.triggerAction", { id: DEV_ID, targetId: tab.targetId });
    const shown = async () =>
      (await targets()).find((t) => t.type === "page" && t.url.endsWith("/popup.html"));
    await expect.poll(async () => (await shown()) !== undefined).toBe(true);
    const { sessionId } = await cdp.send("Target.attachToTarget", {
      targetId: ((await shown()) as Target).targetId,
      flatten: false,
    });
    const panel = new Panel(sessionId);
    await expect.poll(() => panel.ask("document.getElementById('rows').hidden")).toBe(false);
    return panel;
  }

  private send(method: string, params: object = {}): Promise<Record<string, unknown>> {
    const id = this.next++;
    return new Promise((done) => {
      this.waiting.set(id, done);
      const message = JSON.stringify({ id, method, params });
      cdp.send("Target.sendMessageToTarget", { sessionId: this.sessionId, message }).catch(() => {
        done({});
      });
    });
  }

  async ask(expression: string): Promise<unknown> {
    const answer = await this.send("Runtime.evaluate", { expression, returnByValue: true });
    return (answer["result"] as { value?: unknown } | undefined)?.value;
  }

  async press(words: string): Promise<void> {
    const [x, y] = (await this.ask(
      `(() => { const b = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)}).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`,
    )) as [number, number];
    for (const type of ["mousePressed", "mouseReleased"]) {
      await this.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  }

  async key(key: string): Promise<void> {
    for (const type of ["rawKeyDown", "keyUp"]) {
      await this.send("Input.dispatchKeyEvent", {
        type,
        key,
        code: key,
        windowsVirtualKeyCode: 27,
      });
    }
  }

  words = () => this.ask("document.getElementById('body').innerText") as Promise<string>;
  close = () => this.ask("window.close()");
}

const stored = (key: string) =>
  worker.evaluate(
    async (key) => (await chrome.storage.session.get(key))[key] as Record<string, unknown>,
    key,
  );
/** Waits until so many screens are read; more may be by the time that is seen. */
const reached = (screens: number) =>
  expect
    .poll(async () => Number((await stored("reading"))?.["done"] ?? 0), { intervals: [100] })
    .toBeGreaterThanOrEqual(screens);
const sent = () => readFileSync(join(root, "host", "count"), "utf8").length;
const mayReadPage = () =>
  worker.evaluate(() => chrome.permissions.contains({ permissions: ["scripting"] }));

const zoomTo = (zoom: number) =>
  worker.evaluate(async (zoom) => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await chrome.tabs.setZoom(tab?.id as number, zoom);
  }, zoom);

async function openPage(name: string): Promise<Page> {
  for (const open of context.pages().slice(1)) await open.close();
  const page = await context.newPage();
  await page.goto(`${origin}/${name}`);
  await page.bringToFront();
  await page.waitForTimeout(200);
  return page;
}

/** Waits until the page is read and what became of it is known. */
async function finished(before: unknown): Promise<Record<string, unknown>> {
  await expect
    .poll(
      async () => {
        const last = await stored("lastSave");
        return last !== undefined && last["id"] !== before && last["phase"] !== "saving";
      },
      { timeout: 150_000 },
    )
    .toBe(true);
  return stored("lastSave");
}

interface Made {
  last: Record<string, unknown>;
  png: Buffer;
  mime: string;
  input: Record<string, unknown>;
}
async function capture(name: string): Promise<Made> {
  const before = (await stored("lastSave"))?.["id"];
  const panel = await Panel.open(`${origin}/${name}`);
  await panel.press("Capture Whole Page");
  const last = await finished(before);
  await panel.close();
  expect(last).toMatchObject({ kind: "whole", phase: "saved" });
  const input = JSON.parse(readFileSync(join(root, "host", "last.json"), "utf8")).params.inputs[0];
  const { base64, ...rest } = input;
  return { last, png: Buffer.from(base64, "base64"), mime: input.mime, input: rest };
}

interface Compared {
  sizes: [number, number][];
  /** Pixels that differ clearly, and the first and last row that has one. */
  off: number;
  rows: [number, number] | undefined;
}
/** Compares two pictures in a page of its own, a piece at a time. */
async function compare(made: Buffer, truth: Buffer, name: string): Promise<Compared> {
  if (OUT !== undefined) {
    writeFileSync(join(OUT, `${name}-joined.png`), made);
    writeFileSync(join(OUT, `${name}-browser.png`), truth);
  }
  const page = await context.newPage();
  const answer = await page.evaluate(
    async (pictures) => {
      const [a, b] = await Promise.all(
        pictures.map(async (base64) =>
          createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))])),
        ),
      );
      if (a === undefined || b === undefined) throw new Error("no pictures");
      const [w, h] = [Math.min(a.width, b.width), Math.min(a.height, b.height)];
      let off = 0;
      let rows: [number, number] | undefined;
      const read = (from: ImageBitmap, top: number, tall: number) => {
        const g = new OffscreenCanvas(w, tall).getContext(
          "2d",
        ) as OffscreenCanvasRenderingContext2D;
        g.drawImage(from, 0, -top);
        return g.getImageData(0, 0, w, tall).data;
      };
      for (let top = 0; top < h; top += 1000) {
        const tall = Math.min(1000, h - top);
        const [p, q] = [read(a, top, tall), read(b, top, tall)];
        for (let i = 0; i < p.length; i += 4) {
          const by = [0, 1, 2].map((c) => Math.abs((p[i + c] ?? 0) - (q[i + c] ?? 0)));
          if (Math.max(...by) <= 24) continue;
          off += 1;
          const row = top + Math.floor(i / 4 / w);
          rows = [rows?.[0] ?? row, row];
        }
      }
      return { sizes: [a, b].map((x) => [x.width, x.height] as [number, number]), off, rows };
    },
    [made, truth].map((picture) => picture.toString("base64")),
  );
  await page.close();
  return answer;
}

/** The browser's own picture of the whole page, from a tab nothing was done to. */
async function truthOf(name: string, prepare?: (page: Page) => Promise<void>): Promise<Buffer> {
  const page = await context.newPage();
  await page.goto(`${origin}/${name}`);
  await prepare?.(page);
  await page.waitForTimeout(400);
  const picture = await page.screenshot({ fullPage: true });
  await page.close();
  return picture;
}

for (const scale of [2, 1]) {
  test.describe(`on a display with ${scale} pixels to the point`, () => {
    test.beforeAll(() => launch(scale));
    test.afterAll(() => context?.close());

    test("a page with a bar that sticks, smooth scrolling and a bubble is joined without a seam", async () => {
      expect(await worker.evaluate(() => typeof chrome.scripting)).toBe("undefined");
      const page = await openPage("sticky");
      await page.evaluate(() => scrollTo({ top: 900, behavior: "instant" }));
      const { png, mime, last, input } = await capture("sticky");
      expect(mime).toBe("image/png");
      expect(input).toMatchObject({
        kind: "data",
        title: "Sticky",
        sourceTitle: "Sticky",
        sourceUrl: `${origin}/sticky`,
      });
      expect(last["extent"]).toBeUndefined();
      const compared = await compare(png, await truthOf("sticky"), `sticky-${scale}x`);
      expect(compared.sizes[0]).toEqual(compared.sizes[1]);
      // The bubble floats at the first window's corner here, and at the page's in the browser's own.
      expect(compared.off).toBeLessThan(2 * 64 * 64 * scale * scale);
      // The page's own scripts saw a scroll and nothing else, and it stands where it was.
      expect(await page.evaluate(() => scrollY)).toBe(900);
      expect(await page.evaluate(() => (window as never as { changes: number }).changes)).toBe(0);
      expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
      // What it took to scroll is given back, and nothing runs in the page any more.
      expect(await mayReadPage()).toBe(false);
      expect(
        await worker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          try {
            const target = { tabId: tab?.id as number };
            await chrome.scripting.executeScript({ target, func: () => 1 });
            return "ran";
          } catch {
            return "refused";
          }
        }),
      ).toBe("refused");
    });

    for (const zoom of [0.9, 1.1, 1.25]) {
      test(`at ${Math.round(zoom * 100)}% there is no seam either`, async () => {
        const page = await openPage("rtl");
        await zoomTo(zoom);
        await page.waitForTimeout(300);
        const { png } = await capture("rtl");
        // Every section is one color from edge to edge, so a seam shows as a row that is not.
        const rows = await strayRows(png, `zoom-${zoom}-${scale}x`);
        // A new tab of the same site has the same zoom, so the browser's own picture has it too.
        const compared = await compare(png, await truthOf("rtl"), `zoom-${zoom}-${scale}x`);
        await zoomTo(1);
        // Playwright cuts that one at the page's size in points, so it reaches 80% of the way at 125%.
        expect(compared.off).toBe(0);
        expect(rows.size[1]).toBeCloseTo((60 + 8 * 371) * scale * zoom, -1);
        expect(rows.borders).toHaveLength(8);
        for (const [i, at] of rows.borders.entries()) {
          expect(Math.abs(at - (60 + (i + 1) * 371) * scale * zoom)).toBeLessThanOrEqual(2 * scale);
        }
      });
    }
  });
}

/** Where the right edge of a joined page changes its color: once at the foot of each section. */
async function strayRows(png: Buffer, name: string) {
  if (OUT !== undefined) writeFileSync(join(OUT, `${name}-joined.png`), png);
  const page = await context.newPage();
  const answer = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(
      new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]),
    );
    const g = new OffscreenCanvas(1, bitmap.height).getContext(
      "2d",
    ) as OffscreenCanvasRenderingContext2D;
    g.drawImage(bitmap, -4, 0);
    const { data } = g.getImageData(0, 0, 1, bitmap.height);
    const borders: number[] = [];
    let last = "";
    for (let y = 0; y < bitmap.height; y += 1) {
      const color = [0, 1, 2].map((c) => data[y * 4 + c]).join();
      // The first change is the header's foot; a border's own rows belong to the section above.
      if (color !== last && y > 0 && y - (borders.at(-1) ?? -9) > 6) borders.push(y);
      last = color;
    }
    return { size: [bitmap.width, bitmap.height] as [number, number], borders: borders.slice(1) };
  }, png.toString("base64"));
  await page.close();
  return answer;
}

test.describe("the pages people meet", () => {
  test.beforeAll(() => launch(1));
  test.afterAll(() => context?.close());

  test("what sticks at the side or over a section stands once, at its own place", async () => {
    await openPage("sidebar");
    const { png } = await capture("sidebar");
    const compared = await compare(png, await truthOf("sidebar"), "sidebar");
    expect(compared).toMatchObject({ off: 0 });
    expect(compared.sizes[0]).toEqual(compared.sizes[1]);
  });

  test("a bar that a script fixes to the window is there once, and nothing jumps", async () => {
    await openPage("turning");
    const { png } = await capture("turning");
    expect(await compare(png, await truthOf("turning"), "turning")).toMatchObject({ off: 0 });
  });

  test("pictures that load as one scrolls, and fade in, are all there", async () => {
    await openPage("lazy");
    const { png } = await capture("lazy");
    const truth = await truthOf("lazy", async (page) => {
      await page.evaluate(() => {
        for (const image of document.images) image.loading = "eager";
      });
      await page.waitForTimeout(1200);
    });
    expect(await compare(png, truth, "lazy")).toMatchObject({ off: 0 });
  });

  test("a page that never ends is saved for 20 screens, and the panel says so", async () => {
    const page = await openPage("feed");
    const height = await page.evaluate(() => innerHeight);
    const { png, last } = await capture("feed");
    expect(last["extent"]).toEqual({ screens: 20 });
    const compared = await compare(png, await truthOf("feed-still"), "feed");
    expect(compared.off).toBe(0);
    expect(compared.sizes[0]?.[1]).toBe(20 * height);
  });

  test("a page wider than the window is saved as wide as the window, and the panel says so", async () => {
    await openPage("wide");
    const { png, last } = await capture("wide");
    expect(last["extent"]).toEqual({ wide: true });
    expect(await compare(png, await truthOf("wide"), "wide")).toMatchObject({ off: 0 });
  });

  test("where a part of the page scrolls, that part is saved", async () => {
    await openPage("inner");
    const { png, last } = await capture("inner");
    expect(last["extent"]).toEqual({ only: "part" });
    const truth = await truthOf("inner-still");
    const cut = await cutLeft(truth, 200);
    const compared = await compare(png, cut, "inner");
    expect(compared.off).toBe(0);
    expect(compared.sizes[0]).toEqual(compared.sizes[1]);
  });

  test("where no part is plainly the main one, what the tab shows is saved", async () => {
    const page = await openPage("panes");
    const { png, last } = await capture("panes");
    expect(last["extent"]).toEqual({ only: "window" });
    expect(await compare(png, await page.screenshot(), "panes")).toMatchObject({ off: 0 });
  });

  for (const name of ["rtl", "dark", "short"]) {
    test(`a ${name} page is the browser's own picture of it`, async () => {
      await openPage(name);
      const { png, last } = await capture(name);
      expect(last["extent"]).toBeUndefined();
      const compared = await compare(png, await truthOf(name), name);
      expect(compared.off).toBe(0);
      expect(compared.sizes[0]).toEqual(compared.sizes[1]);
    });
  }

  test("a page that changes its height while it is read has no jump", async () => {
    await openPage("changing");
    const { png } = await capture("changing");
    const compared = await compare(png, await truthOf("changing?still"), "changing");
    // What went while it was read had been taken already, so the picture is the page before.
    expect(compared).toMatchObject({ off: 0 });
  });

  test("a photograph is a JPEG within the limits", async () => {
    await openPage("photo");
    const { png, mime } = await capture("photo");
    expect(mime).toBe("image/jpeg");
    expect(png.length).toBeLessThanOrEqual(21_000_000);
    expect((await compare(png, await truthOf("photo"), "photo")).sizes[0]?.[1]).toBe(6000);
  });

  test("a person who scrolls meanwhile changes nothing in the picture", async () => {
    const page = await openPage("dark");
    let on = true;
    const scrolling = (async () => {
      for (let i = 0; on && i < 8; i += 1) {
        await page.waitForTimeout(430);
        await page.evaluate((i) => scrollBy({ top: i % 2 ? -350 : 500, behavior: "instant" }), i);
      }
    })();
    const { png } = await capture("dark");
    on = false;
    await scrolling;
    expect(await compare(png, await truthOf("dark"), "scrolled")).toMatchObject({ off: 0 });
  });

  test("Stop and Escape leave nothing behind, in the page or in Squurl", async () => {
    for (const how of ["Stop", "Escape"]) {
      const page = await openPage("sticky");
      await page.evaluate(() => scrollTo({ top: 700, behavior: "instant" }));
      const [before, count] = [await stored("lastSave"), sent()];
      const panel = await Panel.open(`${origin}/sticky`);
      await panel.press("Capture Whole Page");
      await reached(2);
      expect(await panel.words()).toMatch(/Capturing the whole page[\s\S]*Screen \d of 7/);
      expect(await worker.evaluate(() => chrome.action.getBadgeText({}))).toBe("…");
      if (how === "Stop") await panel.press("Stop");
      else await panel.key("Escape");
      await expect.poll(mayReadPage).toBe(false);
      await expect.poll(() => stored("reading")).toBeUndefined();
      expect(await page.evaluate(() => scrollY)).toBe(700);
      expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
      await expect.poll(() => worker.evaluate(() => chrome.action.getBadgeText({}))).toBe("");
      expect(await stored("lastSave")).toEqual(before);
      expect(sent()).toBe(count);
      await panel.close();
    }
  });

  test("the panel may close: the page is read on, and the panel opened again says how far", async () => {
    await openPage("sticky");
    const before = (await stored("lastSave"))?.["id"];
    const panel = await Panel.open(`${origin}/sticky`);
    await panel.press("Capture Whole Page");
    await reached(1);
    await panel.close();
    const again = await Panel.open(`${origin}/sticky`);
    expect(await again.words()).toContain("Capturing the whole page");
    await finished(before);
    await expect
      .poll(() => again.words())
      .toContain("A picture of the whole page is in your Inbox.");
    await again.close();
  });

  for (const [what, leave] of [
    ["another tab in front", async () => void (await context.newPage())],
    ["the tab closed", (page: Page) => page.close()],
    ["another page in the tab", (page: Page) => page.goto(`${origin}/short`)],
  ] as const) {
    test(`${what} ends it with one line, and nothing is saved`, async () => {
      await openPage("short");
      const page = await context.newPage();
      await page.goto(`${origin}/sticky`);
      await page.bringToFront();
      const [before, count] = [(await stored("lastSave"))?.["id"], sent()];
      const panel = await Panel.open(`${origin}/sticky`);
      await panel.press("Capture Whole Page");
      await reached(2);
      await leave(page);
      const last = await finished(before);
      expect(last).toMatchObject({ kind: "whole", phase: "failed", reason: "page_left" });
      expect(sent()).toBe(count);
      expect(await mayReadPage()).toBe(false);
      if (!page.isClosed() && page.url().endsWith("/sticky")) {
        expect(await page.evaluate(() => scrollY)).toBe(0);
      }
    });
  }

  test("a permission left over from a browser that closed is given back at the next start", async () => {
    await openPage("sticky");
    const panel = await Panel.open(`${origin}/sticky`);
    await panel.press("Capture Whole Page");
    await expect.poll(mayReadPage).toBe(true);
    await context.close();
    await launch(1);
    await expect.poll(mayReadPage, { timeout: 10_000 }).toBe(false);
  });
});

test.describe("a very tall page", () => {
  test.beforeAll(() => launch(2));
  test.afterAll(() => context?.close());

  test("is taken to its end, a little less sharp", async () => {
    test.setTimeout(180_000);
    await openPage("tall");
    const started = Date.now();
    const { png, mime, last } = await capture("tall");
    console.log(`tall: ${Date.now() - started} ms, ${mime}, ${png.length} bytes`);
    expect(last["extent"]).toBeUndefined();
    const size = await strayRows(png, "tall");
    expect(size.size[0] * size.size[1]).toBeLessThanOrEqual(100_100_000);
    expect(size.size[1] / size.size[0]).toBeCloseTo(26, 1);
    expect(size.borders).toHaveLength(64);
  });

  test("that is as heavy as a page can be still fits, and all of it is there", async () => {
    test.setTimeout(240_000);
    await openPage("heavy");
    const started = Date.now();
    const { png, mime, last } = await capture("heavy");
    const { size } = await strayRows(png, "heavy");
    console.log(`heavy: ${Date.now() - started} ms, ${mime}, ${png.length} bytes, ${size}`);
    expect(mime).toBe("image/jpeg");
    expect(png.length).toBeLessThanOrEqual(21_000_000);
    expect(last["extent"]).toBeUndefined();
    expect(size[0]).toBeGreaterThanOrEqual(1000);
    expect(size[1] / size[0]).toBeCloseTo(24, 1);
  });
});

test.describe("when something is in the way", () => {
  test.afterEach(() => context?.close());

  test("scroll bars are in no picture", async () => {
    await launch(1, { bars: true });
    for (const name of ["sticky", "inner", "barred"]) {
      const page = await openPage(name);
      const room = await page.evaluate(() => innerWidth - document.documentElement.clientWidth);
      const { png } = await capture(name);
      const { edge, width } = await rightEdge(png);
      console.log(`${name}: the bar takes ${room}, the picture is ${width} wide`);
      // Each section's one color goes to the very edge.
      expect(edge).toBe(0);
      if (name === "barred") expect([room, width]).toEqual([16, 984]);
    }
  });

  test("a worker that stops leaves the page to put itself back", async () => {
    await launch(1);
    const page = await openPage("sticky");
    await page.evaluate(() => scrollTo({ top: 700, behavior: "instant" }));
    const panel = await Panel.open(`${origin}/sticky`);
    await panel.press("Capture Whole Page");
    await reached(3);
    await worker.evaluate(() => void setTimeout(() => chrome.runtime.reload(), 0));
    await expect.poll(() => page.evaluate(() => scrollY), { timeout: 20_000 }).toBe(700);
    expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
  });
});

/** How many of the last three columns differ from the fourth, over the whole height. */
async function rightEdge(png: Buffer): Promise<{ edge: number; width: number }> {
  const page = await context.newPage();
  const answer = await page.evaluate(async (base64) => {
    const all = await createImageBitmap(
      new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]),
    );
    const g = new OffscreenCanvas(4, all.height).getContext(
      "2d",
    ) as OffscreenCanvasRenderingContext2D;
    g.drawImage(all, 4 - all.width, 0);
    const { data } = g.getImageData(0, 0, 4, all.height);
    const column = (x: number) =>
      Array.from({ length: all.height }, (_, y) => data[(y * 4 + x) * 4]).join();
    return {
      edge: [1, 2, 3].filter((x) => column(x) !== column(0)).length,
      width: all.width,
    };
  }, png.toString("base64"));
  await page.close();
  return answer;
}

/** A picture without its leftmost pixels. */
async function cutLeft(picture: Buffer, by: number): Promise<Buffer> {
  const page = await context.newPage();
  const cut = await page.evaluate(
    async ([base64, by]) => {
      const all = await createImageBitmap(
        new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]),
      );
      const canvas = new OffscreenCanvas(all.width - by, all.height);
      canvas.getContext("2d")?.drawImage(all, -by, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let text = "";
      for (const byte of bytes) text += String.fromCharCode(byte);
      return btoa(text);
    },
    [picture.toString("base64"), by] as const,
  );
  await page.close();
  return Buffer.from(cut, "base64");
}
