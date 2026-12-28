// The extension against the REAL chain a person uses: the built extension (`pnpm build:e2e`) in
// Playwright's Chromium, the debug `SquurlNativeHost` Chrome starts, the socket, the app-level
// service and the library. The service is the debug `squurl rpc --stdio --library <dir>
// --service <support>`, driven on its `app` session as the app would drive it (the built-binary
// suites' ServiceRig does the same). Run it with `just extension-real`.
//
// Confinement: everything lives in one mkdtemp folder under /private/tmp: the support folder (the
// browser gets `SQUURL_SUPPORT` and a temporary `CFFIXED_USER_HOME`, so the host it starts
// inherits both), the library and the browser profile. The spec refuses to run unless both
// binaries are debug builds (only those read `SQUURL_SUPPORT`; a release host would use the
// person's real support folder and Inbox), and it stops before any save unless the host Chrome
// started reports this run's own library.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Browser,
  type BrowserContext,
  chromium,
  expect,
  type Page,
  test,
  type Worker,
} from "@playwright/test";
import { extensionIdFromKey, pemBody } from "../src/build-check.ts";
import { APP_VERSION_PATTERN } from "../src/state.ts";
import { Panel } from "./panel.ts";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(here, "../.output/chrome-mv3-e2e");
const binDir = resolve(here, "../../../native/.build/debug");
const HOST = join(binDir, "SquurlNativeHost");
const SQUURL = join(binDir, "squurl");
const DEV_ID = extensionIdFromKey(
  pemBody(readFileSync(resolve(here, "../dev-public-key.txt"), "utf8")),
);
const origin = (id: string) => `chrome-extension://${id}/`;
// `--fake-fetch` serves this host's 4x2 PNG and fails every other address: no save reaches the
// network. Pages and links are stored as links, which fetch nothing.
const IMAGE = "https://media.squurl.test/image.png";
const built = existsSync(HOST) && existsSync(SQUURL) && existsSync(extensionDir);

/** Only a debug build carries the override's name; `just build` fails a release binary that does. */
function requireDebug(path: string) {
  if (!readFileSync(path).includes("SQUURL_SUPPORT")) {
    throw new Error(`${path} is not a debug build; it would use the real support folder`);
  }
}

/** `squurl rpc --stdio --library --service`: the service, with an `app` session open. */
class Service {
  readonly lines: string[] = [];
  private waiters = new Set<() => void>();
  private next = 1;
  private constructor(readonly proc: ChildProcessWithoutNullStreams) {
    let rest = "";
    proc.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      const parts = (rest + chunk).split("\n");
      rest = parts.pop() ?? "";
      this.lines.push(...parts);
      for (const wake of this.waiters) wake();
    });
    proc.stderr.resume();
    proc.once("exit", () => {
      this.exited = true;
      for (const wake of this.waiters) wake();
    });
  }
  private exited = false;

  static async start(base: string, support: string): Promise<Service> {
    const service = new Service(
      spawn(
        SQUURL,
        [
          "rpc",
          "--stdio",
          "--fake-fetch",
          "--library",
          join(base, "lib"),
          "--service",
          support,
          "--extension-origin",
          origin(DEV_ID),
        ],
        { env: confinedEnv(base, support), cwd: base },
      ),
    );
    running.add(service);
    service.send(
      'open app {"name":"Squurl","kind":"app","scopes":["read","add","organize","canvas","settings","destroy"]}',
    );
    // A release `squurl` refuses `rpc` and exits: this line is also the proof of a debug build.
    await service.line((l) => l.startsWith("opened app "));
    return service;
  }

  send(line: string) {
    this.proc.stdin.write(`${line}\n`);
  }

  line(match: (line: string) => boolean, ms = 30_000): Promise<string> {
    return new Promise((done, fail) => {
      const check = () => {
        const found = this.lines.find(match);
        if (found === undefined && !this.exited) return false;
        clearTimeout(timer);
        this.waiters.delete(check);
        if (found === undefined) fail(new Error("the service exited"));
        else done(found);
        return true;
      };
      const timer = setTimeout(() => {
        this.waiters.delete(check);
        fail(new Error(`no matching line from the service in ${ms} ms`));
      }, ms);
      if (!check()) this.waiters.add(check);
    });
  }

  // biome-ignore lint/suspicious/noExplicitAny: test reads of the contract's results
  async app(command: string, params: object = {}): Promise<any> {
    const id = `r${this.next++}`;
    this.send(`req app ${JSON.stringify({ v: 1, id, command, params })}`);
    const prefix = "res app ";
    const line = await this.line(
      (l) => l.startsWith(prefix) && JSON.parse(l.slice(prefix.length)).id === id,
    );
    const answer = JSON.parse(line.slice(prefix.length));
    if (answer.status !== "ok") throw new Error(`${command}: ${line}`);
    return answer.result;
  }

  async stop() {
    running.delete(this);
    if (this.proc.exitCode !== null || this.proc.signalCode !== null) return;
    const exited = new Promise((done) => this.proc.once("exit", done));
    this.proc.stdin.end();
    const kill = setTimeout(() => this.proc.kill("SIGKILL"), 5_000);
    await exited;
    clearTimeout(kill);
  }
}

const running = new Set<Service>();
// Never leave a service behind, also when the runner is interrupted.
process.once("exit", () => {
  for (const service of running) service.proc.kill("SIGKILL");
});

/** The environment for the browser and the service: this run's folders and nothing else. */
function confinedEnv(base: string, support: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("SQUURL_") && key !== "CFFIXED_USER_HOME") env[key] = value;
  }
  env["SQUURL_SUPPORT"] = support;
  env["CFFIXED_USER_HOME"] = join(base, "home");
  return env;
}

let base: string;
let support: string;
let context: BrowserContext;
let service: Service | undefined;
let dev: Worker;
let other: Worker;
let otherId: string;
let libraryId: string;

type Hooks = {
  __squurlTestMenuClick(info: object, tabId?: number): Promise<{ text: string; title: string }>;
  __squurlTestStatus(): Promise<void>;
};
const menuClick = (worker: Worker, kind: string, info: object) =>
  worker.evaluate(([i]) => (globalThis as never as Hooks).__squurlTestMenuClick(i), [
    { menuItemId: `squurl-${kind}`, ...info },
  ] as const);
const badge = (worker: Worker) =>
  worker.evaluate(async () => ({
    text: await chrome.action.getBadgeText({}),
    title: await chrome.action.getTitle({}),
  }));
/** The host's raw answer to `{host:"status"}`, sent exactly as the extension sends it. */
const rawStatus = (worker: Worker) =>
  worker.evaluate(() => chrome.runtime.sendNativeMessage("com.squurl.host", { host: "status" }));
const spooled = () => {
  const folder = join(support, "Inbox", "new");
  return existsSync(folder) ? readdirSync(folder).filter((n) => !n.startsWith(".")) : [];
};
/** A message as the popup's page sends it (the rows, Show, Open), run by the worker. */
const fromPopup = (worker: Worker, message: object) =>
  worker.evaluate(
    ([m]) =>
      (globalThis as never as { __squurlTestPopup(m: object): Promise<void> }).__squurlTestPopup(m),
    [message] as const,
  );
/** The last save, as the popup reads it. */
const lastSave = (worker: Worker) =>
  worker.evaluate(
    async () =>
      (await chrome.storage.session.get("lastSave"))["lastSave"] as Record<string, unknown>,
  );
/** The host's raw answer to a message, sent exactly as the extension sends it. */
const rawHost = (worker: Worker, message: object) =>
  worker.evaluate(([m]) => chrome.runtime.sendNativeMessage("com.squurl.host", m), [
    message,
  ] as const);

/**
 * Clicks the extension's icon over the web page, as the person does: Chrome's own action, run
 * through the DevTools protocol on the page's tab target, which grants `activeTab` as a click
 * does (proven on Chromium 159: before it `captureVisibleTab` is refused).
 */
async function clickIcon(url: string): Promise<void> {
  const browser = context.browser();
  if (browser === null) throw new Error("no browser to ask");
  const cdp = await browser.newBrowserCDPSession();
  const { targetInfos } = (await cdp.send("Target.getTargets", { filter: [{}] })) as {
    targetInfos: { type: string; url: string; targetId: string }[];
  };
  // Every kind of target: by default the protocol leaves out the "tab" ones.
  const tab = targetInfos.find((t) => t.type === "tab" && t.url === url);
  if (tab === undefined) throw new Error("the web page's tab is not open");
  // An experimental domain Playwright's types do not list.
  const send = cdp.send.bind(cdp) as unknown as (method: string, params: object) => Promise<void>;
  await send("Extensions.triggerAction", { id: DEV_ID, targetId: tab.targetId });
  await cdp.detach();
}

/** A real press on a button of the open panel, which lets the extension ask for its permission. */
async function pressInPanel(words: string): Promise<void> {
  const cdp = await (context.browser() as Browser).newBrowserCDPSession();
  const shown = async () =>
    (
      (await cdp.send("Target.getTargets", { filter: [{}] })) as {
        targetInfos: { type: string; url: string; targetId: string }[];
      }
    ).targetInfos.find((t) => t.type === "page" && t.url.endsWith("/popup.html"))?.targetId;
  await expect.poll(shown).toBeDefined();
  const { sessionId } = await cdp.send("Target.attachToTarget", {
    targetId: (await shown()) as string,
    flatten: false,
  });
  const waiting = new Map<number, (result: { result?: { value?: unknown } }) => void>();
  cdp.on("Target.receivedMessageFromTarget", ({ message }) => {
    const { id, result } = JSON.parse(message);
    waiting.get(id)?.(result ?? {});
  });
  const send = (method: string, params: object) =>
    new Promise<{ result?: { value?: unknown } }>((done) => {
      const id = waiting.size + 1;
      waiting.set(id, done);
      const message = JSON.stringify({ id, method, params });
      void cdp.send("Target.sendMessageToTarget", { sessionId, message });
    });
  const find = `(() => { const b = [...document.querySelectorAll("button:enabled")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})?.getBoundingClientRect(); return b && b.width > 0 ? [b.x + 20, b.y + 10] : null; })()`;
  let at: unknown = null;
  await expect
    .poll(async () => {
      at = (await send("Runtime.evaluate", { expression: find, returnByValue: true })).result
        ?.value;
      return at;
    })
    .not.toBeNull();
  const [x, y] = at as [number, number];
  for (const type of ["mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
  await cdp.detach();
}

/** A plain web page on this machine, for the popup's rows. */
let web: Server | undefined;
let webUrl = "";
const WEB_TITLE = "Spring type specimens";
/** The item Show in Squurl was asked for while Squurl ran. */
let shownItem = "";
/** Opens the web page in front, closing every other page (the popup's window is this one). */
async function openWebPage(path: string) {
  for (const open of context.pages()) await open.close();
  const page = await context.newPage();
  await page.goto(`${webUrl}${path}`);
  await page.bringToFront();
  return page;
}

const setOrigins = (ids: string[]) =>
  writeFileSync(
    join(support, "credentials", "extension-origins.json"),
    JSON.stringify({ v: 1, origins: ids.map(origin) }),
    { mode: 0o600 },
  );
type Item = {
  id: string;
  kind: string;
  url?: string;
  sourceUrl?: string;
  mime?: string;
  width: number;
  height: number;
};
/** Every item in the library, read on the app session. */
async function items(): Promise<Item[]> {
  const live = service as Service;
  const query = await live.app("items.query", { limit: 500 });
  const ids = query.rows.map((row: unknown[]) => row[0]);
  return ids.length === 0 ? [] : (await live.app("items.get", { ids })).items;
}
const saved = { text: "✓", title: "Saved to Squurl" };
const queued = { text: "✓", title: "Saved. Squurl will add it as soon as it can." };

test.describe.configure({ mode: "serial" });
test.skip(
  !built,
  "the debug SquurlNativeHost, squurl or the e2e extension is not built: run `just extension-real`",
);

test.beforeAll(async () => {
  requireDebug(HOST);
  requireDebug(SQUURL);
  // Short, because `<support>/run/core.sock` must fit in 104 bytes.
  base = mkdtempSync("/private/tmp/sqe-");
  support = join(base, "s");
  mkdirSync(join(base, "home"));
  const env = confinedEnv(base, support);
  if (env["SQUURL_SUPPORT"] !== support || !support.startsWith(`${base}/`)) {
    throw new Error("SQUURL_SUPPORT is not this run's folder; refusing to start the browser");
  }

  // Chrome's data folder, where the service looks for the browsers on this Mac.
  mkdirSync(join(support, "browsers", "Google", "Chrome"), { recursive: true, mode: 0o700 });
  service = await Service.start(base, support);
  // As the person does in Settings: the extension turned on in one browser makes the `extension`
  // client and its token, and keeps them when the service starts again. Then, as the app does,
  // the development origin on the list the host reads.
  await service.app("extension.setBrowser", { id: "chrome", enabled: true });
  setOrigins([DEV_ID]);
  libraryId = (await service.app("library.info")).id;

  // A second copy of the extension under another key: an id that is not on the origin list. The
  // browser's manifest lets Chrome start the host for it, so the host's own check is what refuses.
  const otherDir = join(base, "other");
  cpSync(extensionDir, otherDir, { recursive: true });
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .publicKey.export({ type: "spki", format: "der" })
    .toString("base64");
  const manifest = JSON.parse(readFileSync(join(otherDir, "manifest.json"), "utf8"));
  writeFileSync(join(otherDir, "manifest.json"), JSON.stringify({ ...manifest, key }));
  otherId = extensionIdFromKey(key);

  const profile = join(base, "profile");
  mkdirSync(join(profile, "NativeMessagingHosts"), { recursive: true });
  writeFileSync(
    join(profile, "NativeMessagingHosts", "com.squurl.host.json"),
    JSON.stringify({
      name: "com.squurl.host",
      description: "Squurl",
      path: realpathSync(HOST),
      type: "stdio",
      allowed_origins: [origin(DEV_ID), origin(otherId)],
    }),
  );

  web = createServer((request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    // Each address draws its own words, so two captures are never the same picture (the library
    // would keep one item, with the first capture's source).
    const path = (request.url ?? "/").replace(/[^a-z/-]/g, "");
    if (path === "/small") {
      response.setHeader("content-type", "image/svg+xml");
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="140"/>');
      return;
    }
    if (path === "/pictures") {
      // The page shows small ones of its own; the largest of each is at the address the app's
      // stand-in for the network answers.
      const img = (large: string, width: number) =>
        `<img src="/small" srcset="/small?${width} 200w, https://media.squurl.test/${large} ${width}w" sizes="100px" width="400" height="280" alt="Specimen ${width}">`;
      response.end(
        `<!doctype html><title>${WEB_TITLE}</title>${img("cover.png", 1600)}${img("status/404", 1200)}${img("image.png", 900)}`,
      );
      return;
    }
    response.end(
      `<!doctype html><title>${WEB_TITLE}</title><body style="margin:0;background:#c2582b${path.endsWith("/tall") ? ";height:5000px" : ""}"><h1>Specimens ${path}</h1>`,
    );
  });
  await new Promise<void>((done) => web?.listen(0, "127.0.0.1", done));
  webUrl = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;

  const both = `${extensionDir},${otherDir}`;
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    env: env as Record<string, string>,
    // The window's own view and no emulated one: Chrome takes its picture now of one, now the other.
    viewport: null,
    // `--enable-unsafe-extension-debugging` lets the protocol run the extension's action.
    args: [
      `--disable-extensions-except=${both}`,
      `--load-extension=${both}`,
      "--enable-unsafe-extension-debugging",
    ],
  });
  const worker = async (id: string) => {
    const find = () => context.serviceWorkers().find((w) => new URL(w.url()).host === id);
    while (!find()) await context.waitForEvent("serviceworker", { timeout: 30_000 });
    return find() as Worker;
  };
  dev = await worker(DEV_ID);
  other = await worker(otherId);

  // The runtime proof of confinement: the host Chrome started found THIS run's service, which a
  // host without this run's SQUURL_SUPPORT cannot. Nothing is saved before this holds.
  const status = await rawStatus(dev);
  if (status?.library?.id !== libraryId) {
    throw new Error(`the host did not reach this run's service: ${JSON.stringify(status)}`);
  }
});

test.afterAll(async () => {
  await context?.close();
  web?.close();
  await service?.stop();
  if (base) rmSync(base, { recursive: true, force: true });
});

test("(d) status as the button asks it: running, paired, this library, nothing spooled", async () => {
  expect(await rawStatus(dev)).toEqual({
    host: "status",
    app: "running",
    appVersion: expect.stringMatching(APP_VERSION_PATTERN),
    paired: true,
    library: { id: libraryId, name: expect.any(String) },
    spooled: 0,
  });
  await dev.evaluate(() => (globalThis as never as Hooks).__squurlTestStatus());
  expect(await badge(dev)).toEqual({ text: "", title: "Squurl" });
});

test("(a) an image, a page and a link saved while the service runs are in the library", async () => {
  expect(
    await menuClick(dev, "image", { srcUrl: IMAGE, pageUrl: "https://example.com/work" }),
  ).toEqual(saved);
  expect(await menuClick(dev, "page", { pageUrl: "https://example.com/page" })).toEqual(saved);
  expect(
    await menuClick(dev, "link", {
      linkUrl: "https://example.com/linked",
      pageUrl: "https://example.com/work",
    }),
  ).toEqual(saved);

  // Each save is its own item: the image is the fetched 4x2 PNG with its page as the source; the
  // page and the link are link items, each with its own address as `url`; the page is its own
  // source, the link's source is the page it was found on.
  const library = await items();
  expect(library).toHaveLength(3);
  const image = library.filter((item) => item.kind === "image");
  expect(image).toEqual([
    expect.objectContaining({
      sourceUrl: "https://example.com/work",
      mime: "image/png",
      width: 4,
      height: 2,
    }),
  ]);
  expect(
    library
      .filter((item) => item.kind === "url")
      .map((item) => [item.url, item.sourceUrl])
      .sort(),
  ).toEqual([
    ["https://example.com/linked", "https://example.com/work"],
    ["https://example.com/page", "https://example.com/page"],
  ]);
  expect(spooled()).toEqual([]);
});

// A link saved from a page keeps both addresses: its own as `url`, the page it was found on as
// `sourceUrl` (contract 0.5.0).
/** The popup's own page, opened as the icon opens it (it tells the worker it opened). */
const openPopup = async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${DEV_ID}/popup.html`);
  return page;
};

test("the popup after a save says Saved, with the thing's name and site", async () => {
  expect(
    await menuClick(dev, "image", { srcUrl: IMAGE, pageUrl: "https://example.com/work" }),
  ).toEqual(saved);
  const page = await openPopup();
  // This image was saved before, by the menu.
  await expect(page.locator("h1")).toHaveText("Already in Inbox");
  await expect(page.locator("#status")).toHaveText("Connected");
  await expect(page.locator(".it")).toContainText("image.png");
  await expect(page.locator(".it")).toContainText("example.com · image");
  await page.close();
});

test("the popup says where a save went, lets it go elsewhere, and keeps a line on why", async () => {
  const live = service as Service;
  const { collection: show } = await live.app("collections.create", { name: "Trade Show" });
  const { collection: type } = await live.app("collections.create", { name: "Type" });
  await live.app("collections.saveHere", { id: show.id });
  const linkUrl = "https://example.com/why";
  expect(await menuClick(dev, "link", { linkUrl, pageUrl: "https://example.com/" })).toEqual(saved);
  const id = String((await lastSave(dev))["item"]);
  const item = async () => (await live.app("items.get", { ids: [id] })).items[0];
  expect((await item()).collectionIds).toEqual([show.id]);

  const page = await openPopup();
  const place = page.getByRole("combobox");
  const note = page.getByRole("textbox");
  await expect(page.getByLabel("Saved to")).toHaveValue(show.id);
  // Opened after the save, the panel leaves the caret where it is.
  await expect(note).not.toBeFocused();
  await note.fill("The two weights on the cover");
  await note.press("Enter");
  await expect.poll(async () => (await item()).note).toBe("The two weights on the cover");
  await expect(page.locator("#note-mark")).toHaveText("✓");

  await place.selectOption({ label: "Type" });
  await expect.poll(async () => (await item()).collectionIds).toEqual([type.id]);
  await expect(page.getByLabel("Saved to")).toHaveValue(type.id);

  // Escape gives up what was written; what is written when the panel closes is kept.
  await note.fill("no");
  await note.press("Escape");
  await expect(note).toHaveValue("The two weights on the cover");
  await note.fill("The two weights, and the grid");
  await page.close();
  await expect.poll(async () => (await item()).note).toBe("The two weights, and the grid");
  expect((await live.app("items.query", { filter: { text: "grid" } })).rows).toHaveLength(1);

  // Saved again, the note that it has stands there, and a newer one is never written over.
  expect(await menuClick(dev, "link", { linkUrl, pageUrl: "https://example.com/" })).toEqual(saved);
  const again = await openPopup();
  const line = again.getByRole("textbox");
  await expect(line).toHaveValue("The two weights, and the grid");
  await expect(again.getByLabel("Now also in")).toHaveValue(show.id);
  await live.app("items.update", { id, note: "Changed in Squurl" });
  await line.fill("Changed in Chrome");
  await line.press("Enter");
  await expect(again.locator("#note-said")).not.toBeEmpty();
  await expect(line).toHaveValue("Changed in Chrome");
  expect((await item()).note).toBe("Changed in Squurl");
  await again.close();

  // As it was, for the tests that follow.
  await live.app("collections.delete", { id: show.id });
  await live.app("collections.delete", { id: type.id });
  await live.app("items.trash", { ids: [id] });
});

test("a failed save shows ! until the popup is opened, which explains it", async () => {
  const missing = "https://media.squurl.test/missing.png";
  const after = await menuClick(dev, "image", {
    srcUrl: missing,
    pageUrl: "https://example.com/work",
  });
  expect(after.text).toBe("!");
  await new Promise((done) => setTimeout(done, 3000));
  expect((await badge(dev)).text).toBe("!");
  const page = await openPopup();
  await expect(page.locator("h1")).toHaveText("Could not save this image");
  await expect(page.locator(".bd p")).toHaveText(
    "The site did not send it. It may need you to be signed in, or it may have moved.",
  );
  await expect(page.getByRole("button", { name: "Try Again" })).toBeFocused();
  await expect.poll(async () => (await badge(dev)).text).toBe("");
  await page.close();
});

test("a saved link's own address and its found-on page can be read back from the library", async () => {
  const links = (await items()).filter((item) => item.url === "https://example.com/linked");
  expect(links).toEqual([
    expect.objectContaining({ kind: "url", sourceUrl: "https://example.com/work" }),
  ]);
});

test("(c) an extension that is not on the origin list is refused and nothing is written", async () => {
  const before = (await items()).length;
  await expect(rawStatus(other)).rejects.toThrow();
  expect(await menuClick(other, "page", { pageUrl: "https://example.com/refused" })).toEqual({
    text: "!",
    title: "Could not save. Try again.",
  });
  expect((await items()).length).toBe(before);
  expect(spooled()).toEqual([]);
});

test("(e) the popup's icon grants activeTab, and a capture is saved and read back", async () => {
  const page = await openWebPage("/captured");
  // Without the icon's click the browser gives no picture: no other permission covers it.
  await fromPopup(dev, { type: "capture" });
  expect(await lastSave(dev)).toMatchObject({ kind: "capture", phase: "failed" });
  await clickIcon(`${webUrl}/captured`);
  const before = (await items()).length;
  await fromPopup(dev, { type: "capture" });
  const last = await lastSave(dev);
  expect(last).toMatchObject({ kind: "capture", phase: "saved", name: WEB_TITLE });
  expect(last["item"]).toMatch(/^itm_/);
  expect(last["thumb"]).toMatch(/^data:image\/jpeg;base64,/);
  const library = await items();
  expect(library).toHaveLength(before + 1);
  const captured = library.find((item) => item.id === last["item"]) as Item & { title?: string };
  expect(captured).toMatchObject({
    kind: "image",
    mime: "image/png",
    sourceUrl: `${webUrl}/captured`,
    title: WEB_TITLE,
  });
  expect(captured.width).toBeGreaterThan(0);
  await page.close();
});

test("(e) a whole page, pressed in the panel, is one tall picture in the library", async () => {
  const url = `${webUrl}/whole/tall`;
  const page = await openWebPage("/whole/tall");
  const [height, whole] = await page.evaluate(
    () => [innerHeight, document.documentElement.scrollHeight] as const,
  );
  await clickIcon(url);
  await pressInPanel("Capture Whole Page");
  await expect
    .poll(async () => (await lastSave(dev))?.["kind"] === "whole", { timeout: 30_000 })
    .toBe(true);
  await expect.poll(async () => (await lastSave(dev))["phase"], { timeout: 30_000 }).toBe("saved");
  const item = (await itemOf(await lastSave(dev))) as Item & { title?: string };
  expect(item).toMatchObject({
    kind: "image",
    mime: "image/png",
    sourceUrl: url,
    title: WEB_TITLE,
    height: whole,
  });
  expect(whole).toBeGreaterThan(height * 5);
  expect(
    await dev.evaluate(() => chrome.permissions.contains({ permissions: ["scripting"] })),
  ).toBe(false);
  await page.close();
});

test("(e) pictures chosen in the panel are in the library with their page, each once", async () => {
  const url = `${webUrl}/pictures`;
  const page = await openWebPage("/pictures");
  const cdp = await (context.browser() as Browser).newBrowserCDPSession();
  const before = await items();
  for (const marks of [/^sf[sd]$/, /^dfd$/]) {
    const panel = await Panel.open(cdp, DEV_ID, url);
    await panel.press("Choose Pictures…");
    await expect
      .poll(() =>
        panel.ask(
          `document.querySelector("iframe")?.contentDocument?.getElementById("save")?.textContent`,
        ),
      )
      .toBe("Save All 3");
    const sent = Date.now();
    await panel.press("Save All 3");
    await expect
      .poll(
        async () => {
          const last = await lastSave(dev);
          return last?.["phase"] !== "saving" && Number(last?.["at"]) >= sent && last?.["kind"];
        },
        { timeout: 30_000 },
      )
      .toBe("pictures");
    const { marks: became } = (await lastSave(dev))["chosen"] as { marks: string };
    expect(became).toMatch(marks);
    await panel.close();
  }
  const added = (await items()).filter((item) => before.every(({ id }) => id !== item.id));
  expect(added.length).toBeGreaterThan(0);
  for (const item of added) expect(item).toMatchObject({ kind: "image", sourceUrl: url });
  expect(
    await dev.evaluate(() => chrome.permissions.contains({ permissions: ["scripting"] })),
  ).toBe(false);
  await page.close();
});

/** Chrome allows two captures a second (MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND), refused ones
 * included, and the tests take them faster than a person does. */
const captureAgain = (page: Page) => page.waitForTimeout(1100);

/** "Save Page to Squurl" in the menu of the tab in front, showing `path`. */
async function pageFromMenu(path: string): Promise<Record<string, unknown>> {
  const tabId = await dev.evaluate(
    async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id,
  );
  await dev.evaluate(
    ([info, tab]) =>
      (
        globalThis as never as { __squurlTestMenuClick(i: object, t?: number): Promise<unknown> }
      ).__squurlTestMenuClick(info, tab),
    [{ menuItemId: "squurl-page", pageUrl: `${webUrl}${path}` }, tabId] as const,
  );
  return lastSave(dev);
}
const itemOf = async (last: Record<string, unknown>) =>
  (await items()).find((i) => i.id === last["item"]);

test("(e) Save this page saves the tab's own address, title and picture, as the menu does", async () => {
  const page = await openWebPage("/saved-page");
  await clickIcon(`${webUrl}/saved-page`);
  await captureAgain(page);
  await fromPopup(dev, { type: "savePage", pictured: true });
  const last = await lastSave(dev);
  expect(last).toMatchObject({ kind: "page", phase: "saved", name: WEB_TITLE });
  expect(last["thumb"]).toMatch(/^data:image\/jpeg;base64,/);
  const item = await itemOf(last);
  // A link, with what the tab showed as its picture: the whole of the page's window.
  expect(item).toMatchObject({ kind: "url", url: `${webUrl}/saved-page`, mime: "image/jpeg" });
  const shown = await page.evaluate(() => innerWidth / innerHeight);
  expect((item?.width ?? 0) / (item?.height ?? 1)).toBeCloseTo(shown, 1);
  expect(item?.sourceUrl).toBe(`${webUrl}/saved-page`);
  expect(await badge(dev)).toEqual(saved);
  // The menu's "Save Page to Squurl" on the same tab sends the same request: the app answers
  // with the same item, and the last save reads the same but for its own id and moment, and for
  // the small picture, since the link keeps the one it has.
  const fromMenu = await pageFromMenu("/saved-page");
  // The second time it is there already, which the popup is told.
  expect([last["after"], fromMenu["after"]]).toEqual([
    { items: [last["item"]], note: "" },
    { items: [last["item"]], there: [], note: "" },
  ]);
  const same = ({
    id: _id,
    at: _at,
    thumb: _thumb,
    after: _after,
    ...rest
  }: Record<string, unknown>) => rest;
  expect(fromMenu["id"]).not.toBe(last["id"]);
  expect(same(fromMenu)).toEqual(same(last));
  expect(fromMenu["thumb"]).toBeUndefined();
  expect(await badge(dev)).toEqual(saved);
  await page.close();
});

test("(e) a page comes without a picture when the switch is off or the browser gives none", async () => {
  const keep = (on: boolean) =>
    dev.evaluate((on) => chrome.storage.local.set({ pagePicture: on }), on);
  // No click on the icon or in the menu, so no grant: the page is saved and nothing is a problem.
  let page = await openWebPage("/no-grant");
  let last = await pageFromMenu("/no-grant");
  expect(last).toMatchObject({ kind: "page", phase: "saved" });
  expect(last["thumb"]).toBeUndefined();
  expect((await itemOf(last))?.mime).toBeUndefined();
  expect(await badge(dev)).toEqual(saved);

  page = await openWebPage("/switched-off");
  await clickIcon(`${webUrl}/switched-off`);
  await keep(false);
  last = await pageFromMenu("/switched-off");
  expect(last["phase"]).toBe("saved");
  expect((await itemOf(last))?.mime).toBeUndefined();
  // On again, the same page gives the link it already is its picture.
  await keep(true);
  // The switch as the popup shows it counts too, whatever is kept.
  await fromPopup(dev, { type: "savePage", pictured: false });
  expect((await itemOf(await lastSave(dev)))?.mime).toBeUndefined();
  await captureAgain(page);
  const again = await pageFromMenu("/switched-off");
  expect(again["item"]).toBe(last["item"]);
  expect(again["thumb"]).toMatch(/^data:image\/jpeg;base64,/);
  expect((await itemOf(again))?.mime).toBe("image/jpeg");
  await page.close();
});

test("(e) a page that is no longer in front is saved without a picture of another", async () => {
  const page = await openWebPage("/left-behind");
  await clickIcon(`${webUrl}/left-behind`);
  const tabId = await dev.evaluate(
    async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id,
  );
  const other = await context.newPage();
  await other.goto(`${webUrl}/in-front`);
  await other.bringToFront();
  await dev.evaluate(
    ([info, tab]) =>
      (
        globalThis as never as { __squurlTestMenuClick(i: object, t?: number): Promise<unknown> }
      ).__squurlTestMenuClick(info, tab),
    [{ menuItemId: "squurl-page", pageUrl: `${webUrl}/left-behind` }, tabId] as const,
  );
  const last = await lastSave(dev);
  expect(last).toMatchObject({ kind: "page", phase: "saved" });
  expect(await itemOf(last)).toMatchObject({ kind: "url", url: `${webUrl}/left-behind`, width: 0 });
  await other.close();
  await page.close();
});

test("(e) Show in Squurl is answered while Squurl runs; Open opens nothing outside an app", async () => {
  const last = await lastSave(dev);
  shownItem = String(last["item"]);
  expect(await rawHost(dev, { host: "show", item: shownItem })).toEqual({
    host: "show",
    ok: true,
  });
  expect(await rawHost(dev, { host: "show", item: "itm_../../x" })).toEqual({
    host: "show",
    ok: false,
  });
  // The debug host is in no app bundle: it opens nothing.
  expect(await rawHost(dev, { host: "open" })).toEqual({ host: "open", ok: false });
});

test("(b) with nothing listening the save is queued in this run's Inbox", async () => {
  await service?.stop();
  service = undefined;
  expect(await rawStatus(dev)).toEqual({
    host: "status",
    app: "closed",
    appVersion: expect.stringMatching(APP_VERSION_PATTERN),
    paired: true,
    spooled: 0,
  });
  expect(await menuClick(dev, "page", { pageUrl: "https://example.com/queued" })).toEqual(queued);
  // Only the host's `{host:"queued"}` answer gives this title (a time-out shows a failure), and
  // the entry in this run's Inbox is the request that was sent.
  const entries = spooled();
  expect(entries).toHaveLength(1);
  expect(
    readFileSync(join(support, "Inbox", "new", entries[0] as string, "entry.json"), "utf8"),
  ).toContain("https://example.com/queued");
  expect(await rawStatus(dev)).toMatchObject({ app: "closed", spooled: 1 });

  // The refused extension cannot spool either.
  expect(await menuClick(other, "page", { pageUrl: "https://example.com/refused" })).toEqual({
    text: "!",
    title: "Could not save. Try again.",
  });
  expect(spooled()).toHaveLength(1);

  // With no service to ask, the refusal can only be the host's: put the other id on the list the
  // host reads and the same copy is served; take it off and it is refused again.
  setOrigins([DEV_ID, otherId]);
  expect(await rawStatus(other)).toMatchObject({ host: "status", app: "closed", spooled: 1 });
  setOrigins([DEV_ID]);
  await expect(rawStatus(other)).rejects.toThrow();

  // A show while Squurl is closed is refused and starts nothing.
  expect(shownItem).toMatch(/^itm_/);
  expect(await rawHost(dev, { host: "show", item: shownItem })).toEqual({
    host: "show",
    ok: false,
  });

  // A capture waits like any save, and the status counts it.
  const page = await openWebPage("/queued-capture");
  await clickIcon(`${webUrl}/queued-capture`);
  await captureAgain(page);
  await fromPopup(dev, { type: "capture" });
  const { kind, phase, reason } = await lastSave(dev);
  expect({ kind, phase, reason }).toEqual({ kind: "capture", phase: "queued", reason: undefined });
  expect(spooled()).toHaveLength(2);
  expect(await rawStatus(dev)).toMatchObject({ app: "closed", spooled: 2 });

  // So does a page with its picture, which lies beside its entry as a file of its own.
  const queuedPage = await openWebPage("/queued-page");
  await clickIcon(`${webUrl}/queued-page`);
  await captureAgain(queuedPage);
  await fromPopup(dev, { type: "savePage", pictured: true });
  const waiting = await lastSave(dev);
  expect(waiting).toMatchObject({ kind: "page", phase: "queued" });
  expect(waiting["thumb"]).toMatch(/^data:image\/jpeg;base64,/);
  const withPicture = spooled().filter((name) =>
    existsSync(join(support, "Inbox", "new", name, "0.picture")),
  );
  expect(withPicture).toHaveLength(1);
  await queuedPage.close();
});

// The service imports the Inbox when it starts, as the app does at launch (the app's own import
// is in `just smoke`); the entry runs as the `extension` client.
test("(b) once the service starts, the queued entry is imported", async () => {
  service = await Service.start(base, support);
  await expect
    .poll(async () => (await items()).map((item) => item.sourceUrl), { timeout: 60_000 })
    .toContain("https://example.com/queued");
  expect((await items()).filter((item) => item.sourceUrl === "https://example.com/queued")).toEqual(
    [expect.objectContaining({ kind: "url" })],
  );
  // The capture is imported as a picture with its page as the source.
  await expect
    .poll(async () => (await items()).map((item) => item.sourceUrl), { timeout: 60_000 })
    .toContain(`${webUrl}/queued-capture`);
  expect((await items()).filter((item) => item.sourceUrl === `${webUrl}/queued-capture`)).toEqual([
    expect.objectContaining({ kind: "image", mime: "image/png" }),
  ]);
  // And the page as a link with its picture.
  await expect
    .poll(async () => (await items()).find((item) => item.url === `${webUrl}/queued-page`), {
      timeout: 60_000,
    })
    .toMatchObject({ kind: "url", mime: "image/jpeg" });
  await expect.poll(spooled, { timeout: 60_000 }).toEqual([]);
  expect(await rawStatus(dev)).toMatchObject({ app: "running", spooled: 0 });
});

// Last, because the browser starts the extension anew when it is allowed there.
test("(e) of a page saved from an incognito window nothing is kept once that window is closed", async () => {
  const settings = await context.newPage();
  await settings.goto("chrome://extensions/");
  await settings.evaluate(async (extensionId) => {
    type Change = (change: object, done: () => void) => void;
    const { updateProfileConfiguration: profile, updateExtensionConfiguration: extension } = (
      chrome as never as { developerPrivate: Record<string, Change> }
    ).developerPrivate as { [name: string]: Change };
    // Without developer mode Chrome turns off an extension from a folder when it starts it anew.
    await new Promise<void>((done) => profile?.({ inDeveloperMode: true }, done));
    await new Promise<void>((done) => extension?.({ extensionId, incognitoAccess: true }, done));
  }, DEV_ID);
  const find = async (): Promise<Worker | undefined> => {
    for (const worker of context.serviceWorkers().toReversed()) {
      if (new URL(worker.url()).host !== DEV_ID) continue;
      const allowed = await worker
        .evaluate(() => chrome.extension.isAllowedIncognitoAccess())
        .catch(() => false);
      if (allowed) return worker;
    }
    return undefined;
  };
  // The extension's panel wakes its worker.
  await expect
    .poll(
      async () => {
        await settings.goto(`chrome-extension://${DEV_ID}/popup.html`).catch(() => undefined);
        return (await find()) !== undefined;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  dev = (await find()) as Worker;
  await dev.evaluate(() => chrome.storage.local.set({ pagePicture: true }));
  await settings.close();

  const url = `${webUrl}/incognito`;
  const [first, second] = await dev.evaluate(async (url) => {
    const open = async (url: string) =>
      (await chrome.windows.create({ url, incognito: true, focused: true }))?.id as number;
    return [await open("about:blank"), await open(url)] as const;
  }, url);
  await expect
    .poll(() =>
      dev.evaluate(async (windowId) => {
        const [tab] = await chrome.tabs.query({ active: true, windowId });
        return tab?.status;
      }, second),
    )
    .toBe("complete");
  await clickIcon(url);
  await new Promise((done) => setTimeout(done, 1100));
  await fromPopup(dev, { type: "savePage", pictured: true });
  const last = await lastSave(dev);
  // The library has the page with its picture; what the panel remembers has no small copy.
  expect(last).toMatchObject({ kind: "page", phase: "saved", address: url, incognito: true });
  expect(last["thumb"]).toBeUndefined();
  expect(await itemOf(last)).toMatchObject({ kind: "url", url, mime: "image/jpeg" });

  await dev.evaluate((id) => chrome.windows.remove(id), second);
  await new Promise((done) => setTimeout(done, 500));
  expect(await lastSave(dev)).toMatchObject({ address: url });
  await dev.evaluate((id) => chrome.windows.remove(id), first);
  const kept = () => dev.evaluate(async () => Object.keys(await chrome.storage.session.get(null)));
  await expect.poll(kept).not.toContain("lastSave");
});
