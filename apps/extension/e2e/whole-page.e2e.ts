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

async function launch(scale: number): Promise<void> {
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
const sent = () => readFileSync(join(root, "host", "count"), "utf8").length;
const mayReadPage = () =>
  worker.evaluate(() => chrome.permissions.contains({ permissions: ["scripting"] }));

async function openPage(name: string, zoom = 1): Promise<Page> {
  for (const open of context.pages().slice(1)) await open.close();
  const page = await context.newPage();
  await page.goto(`${origin}/${name}`);
  await page.bringToFront();
  if (zoom !== 1) {
    await worker.evaluate(async (zoom) => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      await chrome.tabs.setZoom(tab?.id as number, zoom);
    }, zoom);
  }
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
      { timeout: 80_000 },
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
      const page = await openPage("sticky");
      await page.evaluate(() => scrollTo({ top: 900, behavior: "instant" }));
      const { png, mime, last } = await capture("sticky");
      expect(mime).toBe("image/png");
      expect(last["extent"]).toBeUndefined();
      const compared = await compare(png, await truthOf("sticky"), `sticky-${scale}x`);
      expect(compared.sizes[0]).toEqual(compared.sizes[1]);
      // The bubble floats at the first window's corner here, and at the page's in the browser's own.
      expect(compared.off).toBeLessThan(2 * 64 * 64 * scale * scale);
      // The page's own scripts saw a scroll and nothing else, and it stands where it was.
      expect(await page.evaluate(() => scrollY)).toBe(900);
      expect(await page.evaluate(() => (window as never as { changes: number }).changes)).toBe(0);
      expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
      expect(await mayReadPage()).toBe(false);
    });
  });
}
