// Who made what is saved, as pages of our own name them: in the wall of Choose Pictures…, from the menu
// and for a page, in Playwright's Chromium with a stub in place of the native host.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { Panel } from "./panel.ts";
import { Pages } from "./wall-pages.ts";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(here, "../.output/chrome-mv3-e2e");
const DEV_ID = extensionIdFromKey(
  pemBody(readFileSync(resolve(here, "../dev-public-key.txt"), "utf8")),
);

/** A stub of SquurlNativeHost: it adds whatever it is sent and keeps it. */
const STUB = (node: string) => `#!${node}
const fs = require("fs"), path = require("path");
let parts = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  parts = Buffer.concat([parts, chunk]);
  if (parts.length < 4 || parts.length < 4 + parts.readUInt32LE(0)) return;
  const msg = JSON.parse(parts.subarray(4).toString("utf8"));
  const isSave = msg.command === "items.add";
  if (isSave) fs.appendFileSync(path.join(__dirname, "requests"), JSON.stringify(msg) + "\\n");
  const answer = msg.command === "collections.list"
    ? { status: "ok", id: msg.id, result: { collections: [] } }
    : isSave
    ? { status: "ok", id: msg.id, result: { outcomes: msg.params.inputs.map((_, index) => ({ status: "added", index, id: "itm_01JD3V0000000000000000000A" })) } }
    : { host: "status", app: "running", paired: true, spooled: 0 };
  const body = Buffer.from(JSON.stringify(answer));
  const head = Buffer.alloc(4); head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
});
`;

let root: string;
let pages: Pages;
let context: BrowserContext;
let worker: Worker;
let cdp: CDPSession;

const host = (name: string) => join(root, "host", name);
type Input = { url: string; author?: string };
const sent = (): Input[] =>
  readFileSync(host("requests"), "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .flatMap((line) => JSON.parse(line).params.inputs);

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "squurl-ext-makers-"));
  mkdirSync(join(root, "host"));
  writeFileSync(host("stub-host"), STUB(process.execPath));
  chmodSync(host("stub-host"), 0o755);
  pages = await Pages.start();
  const profile = join(root, "profile");
  mkdirSync(join(profile, "NativeMessagingHosts"), { recursive: true });
  writeFileSync(
    join(profile, "NativeMessagingHosts", "com.squurl.host.json"),
    JSON.stringify({
      name: "com.squurl.host",
      description: "Squurl test host",
      path: host("stub-host"),
      type: "stdio",
      allowed_origins: [`chrome-extension://${DEV_ID}/`],
    }),
  );
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    viewport: null,
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      "--enable-unsafe-extension-debugging",
      // A screen that has room for the panel; without one Chrome draws it only as high as fits.
      "--screen-info={3200x2400 devicePixelRatio=2.0}",
      "--window-size=1100,860",
    ],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  cdp = (await context.browser()?.newBrowserCDPSession()) as CDPSession;
});

test.afterAll(async () => {
  await context?.close();
  pages?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

let panel: Panel | undefined;
test.beforeEach(() => writeFileSync(host("requests"), ""));
test.afterEach(async () => {
  await panel?.close();
  panel = undefined;
  // Whatever was asked of a page, the permission for it is given back.
  await expect.poll(mayReadPage).toBe(false);
});

const mayReadPage = () =>
  worker.evaluate(() => chrome.permissions.contains({ permissions: ["scripting"] }));

async function openPage(name: string): Promise<Page> {
  for (const open of context.pages().slice(1)) await open.close();
  const page = await context.newPage();
  await page.goto(`${pages.origin}${name}`);
  await page.bringToFront();
  return page;
}

/** What each picture on /makers is to be saved with. */
const MAKERS: Record<string, string | undefined> = {
  "/art/stated-600x400.png": "Lena Orsund",
  "/art/work-1000x1000.png": "Mira Holt, Studio Quarterdeck",
  "/art/figure-1100x700.png": "Ada Lind",
  "/art/marked-700x700.png": "<b>Noor</b> Vale",
  "/art/plain-900x600.png": undefined,
  "/art/other-800x500.png": undefined,
};
const makersSent = () =>
  Object.fromEntries(sent().map((input) => [new URL(input.url).pathname, input.author]));

/**
 * The menu's own handler for a picture of the page in front. Chrome's menu cannot be pressed from here, so
 * the permission that press would ask for is asked for in the panel, by `asks`.
 */
async function menuSave(page: Page, path: string, asks = true): Promise<number> {
  panel = await Panel.open(cdp, DEV_ID, page.url());
  if (asks) await panel.askForPage();
  return worker.evaluate(
    async ([url, srcUrl]) => {
      const tab = (await chrome.tabs.query({})).find((one) => one.url === url);
      const hooks = globalThis as never as {
        __squurlTestMenuClick(info: object, tab?: number): Promise<unknown>;
      };
      const from = performance.now();
      await hooks.__squurlTestMenuClick(
        { menuItemId: "squurl-image", srcUrl, pageUrl: url },
        tab?.id,
      );
      return performance.now() - from;
    },
    [page.url(), `${pages.origin}${path}`] as const,
  );
}

test("the pictures chosen in the wall go with the maker the page names for each", async () => {
  const page = await openPage("/makers");
  panel = await Panel.open(cdp, DEV_ID, page.url());
  await panel.press("Choose Pictures…");
  await expect
    .poll(() =>
      panel?.ask(
        `document.querySelector("iframe")?.contentDocument.querySelectorAll(".tile").length`,
      ),
    )
    .toBe(Object.keys(MAKERS).length);
  // With none pressed, the button saves them all.
  await panel.pressOn(
    `() => document.querySelector("iframe").contentDocument.getElementById("save")`,
  );
  await expect.poll(() => sent().length).toBe(Object.keys(MAKERS).length);
  expect(makersSent()).toEqual(MAKERS);
});

test("a picture saved from the menu goes with its maker, and one nobody is named for without", async () => {
  const page = await openPage("/makers");
  for (const [path, maker] of Object.entries(MAKERS)) {
    writeFileSync(host("requests"), "");
    await menuSave(page, path);
    expect(makersSent(), path).toEqual({ [path]: maker });
    await panel?.close();
    await expect.poll(mayReadPage).toBe(false);
  }
});

test("without the permission a picture is saved all the same", async () => {
  const page = await openPage("/makers");
  await menuSave(page, "/art/stated-600x400.png", false);
  expect(makersSent()).toEqual({ "/art/stated-600x400.png": undefined });
});

test("a page that says a great deal holds no save up", async () => {
  const page = await openPage("/wordy");
  const took = await menuSave(page, "/art/n7-900x600.png");
  expect(sent()).toHaveLength(1);
  expect(took).toBeLessThan(5000);
});

test("Save This Page goes with the author of the page", async () => {
  const page = await openPage("/makers");
  panel = await Panel.open(cdp, DEV_ID, page.url());
  await panel.pressOn(`() => document.getElementById("save-page")`);
  await expect.poll(() => sent().length).toBe(1);
  expect(sent()[0]).toMatchObject({ url: page.url(), author: "A Writer" });
});
