// Choose Pictures… in Playwright's Chromium: a real press in the panel over pages of our own, what
// comes out of them, what goes to the native host (a stub, on this run's own profile), and what the
// pages' server sees of it. With `SQUURL_WALL_OUT` set to a folder, pictures of the panel are written
// there to be looked at.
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
import { ALL_OF_IT, Pages } from "./wall-pages.ts";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(here, "../.output/chrome-mv3-e2e");
const DEV_ID = extensionIdFromKey(
  pemBody(readFileSync(resolve(here, "../dev-public-key.txt"), "utf8")),
);
const OUT = process.env["SQUURL_WALL_OUT"];

/**
 * A stub of SquurlNativeHost, by the file `mode`: it adds each picture once and knows one it has
 * seen; `mixed` fails those from /art/n1 on, `slow` takes a second for each request, and `closed`
 * keeps everything for later.
 */
const STUB = (node: string) => `#!${node}
const fs = require("fs"), path = require("path");
const at = (name) => path.join(__dirname, name);
const mode = fs.readFileSync(at("mode"), "utf8");
let parts = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  parts = Buffer.concat([parts, chunk]);
  if (parts.length < 4 || parts.length < 4 + parts.readUInt32LE(0)) return;
  const msg = JSON.parse(parts.subarray(4).toString("utf8"));
  parts = Buffer.alloc(0);
  let answer;
  if (msg.host === "status") {
    answer = { host: "status", app: mode === "closed" ? "closed" : "running", paired: true, spooled: 0 };
  } else if (msg.command === "collections.list") {
    answer = { status: "ok", id: msg.id, result: { collections: [] } };
  } else {
    fs.appendFileSync(at("requests"), JSON.stringify(msg) + "\\n");
    if (mode === "closed") answer = { host: "queued", id: msg.id, entry: "e", why: "closed" };
    else {
      const outcomes = msg.params.inputs.map((input, index) => {
        if (mode === "mixed" && /\\/n1\\d/.test(input.url)) {
          return { status: "failed", index, error: { code: "FETCH_FAILED", message: "x", details: { reason: "http_status" } } };
        }
        const name = at("have-" + Buffer.from(input.url).toString("hex").slice(-80));
        const there = fs.existsSync(name);
        fs.writeFileSync(name, "");
        return { status: there ? "duplicate" : "added", index, id: "itm_01JD3V0000000000000000000A" };
      });
      answer = { status: "ok", id: msg.id, result: { outcomes } };
    }
  }
  setTimeout(() => {
    const body = Buffer.from(JSON.stringify(answer));
    const head = Buffer.alloc(4); head.writeUInt32LE(body.length, 0);
    process.stdout.write(Buffer.concat([head, body]));
  }, mode === "slow" && msg.command ? 1000 : 0);
});
`;

let root: string;
let pages: Pages;
let context: BrowserContext;
let worker: Worker;
let cdp: CDPSession;

const host = (name: string) => join(root, "host", name);
const setMode = (mode: string) => writeFileSync(host("mode"), mode);
type Input = { url: string; sourceUrl?: string; sourceTitle?: string; expect?: string };
const requests = (): Input[][] =>
  readFileSync(host("requests"), "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line).params.inputs);
const sent = () => requests().flat();
const paths = () => sent().map((input) => new URL(input.url).pathname);

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "squurl-ext-wall-"));
  mkdirSync(join(root, "host"));
  writeFileSync(host("stub-host"), STUB(process.execPath));
  chmodSync(host("stub-host"), 0o755);
  if (OUT !== undefined) mkdirSync(OUT, { recursive: true });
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
test.beforeEach(() => {
  setMode("running");
  writeFileSync(host("requests"), "");
});
test.afterEach(async () => {
  await panel?.close();
  panel = undefined;
  // Whatever a test did: the panel's own requests, which say of no page that they come from it,
  // never carry a cookie the browser holds.
  const own = pages.seen.filter((one) => one.referer === undefined && one.mode !== "navigate");
  expect(own.filter((one) => one.cookie?.includes("person"))).toEqual([]);
});

const mayReadPage = () =>
  worker.evaluate(() => chrome.permissions.contains({ permissions: ["scripting"] }));
const last = () =>
  worker.evaluate(
    async () =>
      (await chrome.storage.session.get("lastSave"))["lastSave"] as
        | { phase: string; chosen?: { marks: string } }
        | undefined,
  );

async function openPage(name: string): Promise<Page> {
  for (const open of context.pages().slice(1)) await open.close();
  const page = await context.newPage();
  await page.goto(`${pages.origin}${name}`);
  await page.bringToFront();
  return page;
}

const FRAME = `document.querySelector("iframe")?.contentDocument`;
/** Something asked of the wall's own page, `d`. */
const inWall = <T>(expression: string) =>
  panel?.ask(`((d) => d && (${expression}))(${FRAME})`) as Promise<T>;
const tile = (index: number) => `() => ${FRAME}.querySelectorAll(".tile")[${index}]`;
const button = (id: string) => `() => ${FRAME}.getElementById("${id}")`;
const names = () => inWall<string[]>(`[...d.querySelectorAll(".tile")].map((t) => t.ariaLabel)`);
const says = () => inWall<string>(`d.getElementById("says").textContent`);
const saveSays = () => inWall<string>(`d.getElementById("save").textContent`);
const chosen = () =>
  inWall<number[]>(
    `[...d.querySelectorAll(".tile")].flatMap((t, i) => t.ariaSelected === "true" ? [i] : [])`,
  );
const focused = () => inWall<number>(`[...d.querySelectorAll(".tile")].indexOf(d.activeElement)`);

async function openWall(name: string): Promise<Page> {
  const page = await openPage(name);
  panel = await Panel.open(cdp, DEV_ID, `${pages.origin}${name}`);
  pages.seen.length = 0;
  await panel.press("Choose Pictures…");
  await expect.poll(() => panel?.ask("document.body.className")).toBe("wall");
  return page;
}

/** Waits until every tile near the window has its picture, or its name in place of it. */
const settled = () =>
  expect
    .poll(() =>
      inWall<boolean>(
        `((near) => near.length > 0 && near.every((t) => t.matches(".in, .unseen")))([...d.querySelectorAll(".tile")].filter((t) => t.getBoundingClientRect().top < 440))`,
      ),
    )
    .toBe(true);

async function keep(name: string): Promise<void> {
  if (OUT === undefined || panel === undefined) return;
  await new Promise((done) => setTimeout(done, 350));
  writeFileSync(join(OUT, `${name}.png`), await panel.picture());
}

const over = async () => {
  await expect.poll(async () => (await last())?.phase !== "saving").toBe(true);
  await expect.poll(() => inWall<boolean>(`d.getElementById("stop").hidden`)).toBe(true);
};

test("everything a page shows is there once, at its largest, and nothing small is", async () => {
  await openWall("/everything");
  await settled();
  await keep("everything");
  // Given back before anything is shown.
  expect(await mayReadPage()).toBe(false);
  expect(await says()).toBe("13 pictures, 1 video");
  expect((await names()).slice(0, 5)).toEqual([
    "Harbor at dusk, 2400 by 1500",
    "Picked, 1800 by 1800",
    // Text of the page's is text here.
    "<img src=x onerror=alert(1)> desrever, 1100 by 1100",
    "Under a cover, 1200 by 800",
    "A loop, video, 1000 by 750",
  ]);
  expect(await inWall(`d.getElementById("end").textContent`)).toContain(
    "1 video only streams, so there is no file to save.",
  );
  await panel?.pressOn(button("save"));
  await over();
  await keep("everything-saved");
  expect(new Set(paths())).toEqual(new Set(ALL_OF_IT));
  expect(paths()).toHaveLength(ALL_OF_IT.length);
  for (const input of sent()) {
    expect(input).toEqual({
      kind: "url",
      url: input.url,
      expect: "media",
      sourceUrl: `${pages.origin}/everything`,
      sourceTitle: "Harbor posters",
    });
  }
  expect(await says()).toBe("14 saved to your Inbox.");
});

test("pages with one, with none, and with four hundred", async () => {
  await openWall("/one");
  await settled();
  await keep("one");
  expect(await saveSays()).toBe("Save");
  await panel?.close();
  await openWall("/none");
  await keep("none");
  expect(await inWall(`d.querySelector("h1").textContent`)).toBe("No pictures here");
  expect(await inWall(`d.querySelector("footer").hidden`)).toBe(true);
  await panel?.close();
  await openWall("/many");
  await settled();
  await keep("many");
  expect(await saveSays()).toBe("Save All 400");
  // Only what is near the window is asked for.
  expect(pages.seen.length).toBeLessThan(60);
});

test("nothing of the browser's goes along with a picture, and one that is refused keeps its place", async () => {
  await openWall("/guarded");
  await settled();
  await keep("guarded");
  expect(await names()).toEqual([
    "Asks where it is shown, 900 by 600, not shown",
    // The press lets the extension have what the page in front keeps for itself.
    "For this site alone, 900 by 600",
    "Shared by the rules, 900 by 600",
  ]);
  expect(pages.seen.length).toBeGreaterThan(4);
  expect(pages.seen.filter((one) => one.referer !== undefined)).toEqual([]);
  // The app asks by other rules than a browser: such a one can be chosen all the same.
  await panel?.pressOn(tile(0));
  await panel?.pressOn(button("save"));
  await over();
  expect(paths()).toEqual(["/refused/a-900x600.png"]);
  // A cookie that came back with one stays in that frame: the site's pages never send it.
  await panel?.close();
  pages.seen.length = 0;
  await openPage("/one");
  await expect.poll(() => pages.seen.length).toBeGreaterThan(1);
  for (const { cookie } of pages.seen) expect(cookie).toBe("person=1; person-any=1");
});

test("the keys and the pointer choose, and Escape leads back", async () => {
  await openWall("/many");
  await settled();
  expect(
    await inWall(
      `[d.getElementById("wall").role, d.querySelector(".tile").role, d.querySelectorAll('[tabindex="0"]').length]`,
    ),
  ).toEqual(["listbox", "option", 1]);
  expect(await focused()).toBe(0);
  await panel?.key("ArrowRight");
  await panel?.key(" ");
  expect(await chosen()).toEqual([1]);
  expect(await saveSays()).toBe("Save 1");
  await keep("keys");
  await panel?.key("ArrowDown");
  expect(await focused()).toBe(5);
  await panel?.key("ArrowRight", 8);
  await panel?.key("ArrowRight", 8);
  expect(await chosen()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  await panel?.key("ArrowUp");
  expect(await focused()).toBe(3);
  await panel?.key("Enter");
  expect(await chosen()).toEqual([1, 2, 4, 5, 6, 7]);
  await panel?.key("End");
  expect(await focused()).toBe(399);
  await panel?.key("Home");
  await panel?.pressOn(tile(0));
  await panel?.pressOn(tile(2), 8);
  expect(await chosen()).toEqual([0, 1, 2, 4, 5, 6, 7]);
  expect(await says()).toBe("7 of 400 chosen");
  await panel?.key("a", 4);
  expect(await saveSays()).toBe("Save 400");
  await panel?.key("a", 4);
  expect(await chosen()).toEqual([]);
  await panel?.key("Escape");
  await expect.poll(() => panel?.ask("document.body.className")).toBe("");
  expect(await panel?.ask("document.activeElement.id")).toBe("pictures");
  expect(sent()).toEqual([]);
});

test("the bar names the tile under the pointer, and the keys' own again when the pointer leaves", async () => {
  await openWall("/many");
  await settled();
  const about = () =>
    inWall<string>(
      `d.getElementById("about").hidden ? "" : d.getElementById("about").children[0].textContent`,
    );
  const nameOf = (index: number) =>
    inWall<string>(`d.querySelectorAll(".tile")[${index}].ariaLabel`);
  await panel?.key("ArrowRight");
  const own = await about();
  expect(await nameOf(1)).toContain(own);
  await panel?.moveTo(tile(3));
  const under = await about();
  expect(under).not.toBe(own);
  expect(await nameOf(3)).toContain(under);
  await panel?.moveTo(`() => document.querySelector(".hd")`);
  await expect.poll(about).toBe(own);
  // Whoever uses the pointer alone sees the count again.
  await panel?.pressOn(tile(3));
  expect(await about()).toBe(under);
  await panel?.moveTo(`() => document.querySelector(".hd")`);
  await expect.poll(about).toBe("");
});

test("what is chosen arrives once, and the rest can follow", async () => {
  await openWall("/many");
  await settled();
  const [first] = await names();
  for (const index of [0, 3, 4]) await panel?.pressOn(tile(index));
  await keep("chosen");
  await panel?.pressOn(button("save"));
  await over();
  await keep("chosen-saved");
  expect(sent()).toHaveLength(3);
  expect(await says()).toBe("3 saved to your Inbox.");
  expect((await names())[0]).toBe(`${first}, in Squurl`);
  // What is in Squurl is not chosen again.
  await panel?.pressOn(tile(0));
  expect(await chosen()).toEqual([]);
  expect(await saveSays()).toBe("Save All 397");
  await panel?.close();

  // Opened anew the wall knows nothing of that, and Squurl does.
  await openWall("/many");
  await panel?.pressOn(tile(0));
  await panel?.pressOn(tile(1));
  await panel?.pressOn(button("save"));
  await over();
  expect(await says()).toBe("1 saved to your Inbox, 1 was in Squurl already.");
});

test("those that fail say so, and Try Again sends them alone", async () => {
  setMode("mixed");
  await openWall("/many");
  await settled();
  // The largest first: which of them are n1x is told by their addresses.
  await panel?.key("End");
  await panel?.key("Home");
  await panel?.key("a", 4);
  await panel?.pressOn(button("save"));
  await over();
  await keep("some-failed");
  expect(sent()).toHaveLength(400);
  expect(requests().every((inputs) => inputs.length <= 10)).toBe(true);
  // n10 to n19 and n100 to n199.
  const told = await says();
  expect(told).toMatch(
    /^\d+ saved to your Inbox, \d+ were in Squurl already\. 110 could not be saved\.$/,
  );
  expect((told.match(/\d+/g) ?? []).reduce((sum, n) => sum + Number(n), 0)).toBe(400);
  // Why is said of the picture itself.
  const [one] = (await names()).filter((name) => name.includes("not saved"));
  expect(one).toMatch(/, not saved\. The site did not send it\./);
  await panel?.close();

  setMode("running");
  writeFileSync(host("requests"), "");
  panel = await Panel.open(cdp, DEV_ID, `${pages.origin}/many`);
  await keep("panel-some-failed");
  const before = (await last())?.chosen?.marks;
  await panel.press("Try Again");
  await expect.poll(async () => (await last())?.chosen?.marks !== before).toBe(true);
  await expect.poll(async () => (await last())?.phase).toBe("saved");
  expect(paths()).toHaveLength(110);
  expect(paths().every((path) => /\/n1\d/.test(path))).toBe(true);
});

test("Stop ends it after those on their way; closing the panel does not", async () => {
  setMode("slow");
  await openWall("/many");
  await panel?.pressOn(button("save"));
  await expect.poll(says, { timeout: 15_000 }).toBe("Saving 20 of 400…");
  await keep("saving");
  await panel?.pressOn(button("stop"));
  await over();
  expect(sent().length).toBeLessThan(80);
  expect(await says()).toMatch(/ \d+ were not sent\.$/);
  // The next one from the same wall can be stopped as well.
  await panel?.pressOn(button("save"));
  await expect.poll(says, { timeout: 15_000 }).toMatch(/^Saving [1-9]/);
  expect(await inWall<boolean>(`d.getElementById("stop").disabled`)).toBe(false);
  await panel?.pressOn(button("stop"));
  await over();
  expect(await says()).toMatch(/ \d+ were not sent\.$/);
  await panel?.close();

  writeFileSync(host("requests"), "");
  await openWall("/many");
  await panel?.key("Home");
  for (let step = 0; step < 29; step += 1) await panel?.key("ArrowRight", 8);
  expect((await chosen()).length).toBe(30);
  await panel?.pressOn(button("save"));
  await expect.poll(() => requests().length).toBeGreaterThan(0);
  await panel?.close();
  await expect.poll(async () => (await last())?.phase, { timeout: 20_000 }).toBe("saved");
  expect(sent()).toHaveLength(30);
  panel = await Panel.open(cdp, DEV_ID, `${pages.origin}/many`);
  await keep("panel-saved");
  expect(await panel.words()).toContain("30 pictures");
});

test("while Squurl is closed they wait for it", async () => {
  setMode("closed");
  await openWall("/one");
  await panel?.pressOn(button("save"));
  await over();
  expect(await says()).toBe("1 saved for later.");
  expect((await last())?.chosen?.marks).toBe("q");
});

test("Scroll for More finds what the page loads on the way, and leaves the page where it was", async () => {
  const page = await openWall("/scrolling");
  await settled();
  const few = (await names()).length;
  expect(few).toBeLessThan(6);
  await panel?.pressOn(tile(1));
  await keep("before-scrolling");
  await panel?.press("Scroll for More");
  await expect.poll(async () => (await names()).length, { timeout: 20_000 }).toBe(40);
  await keep("after-scrolling");
  // What was chosen stays chosen, and the permission is given back again.
  expect(await chosen()).toEqual([1]);
  expect(await mayReadPage()).toBe(false);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});
