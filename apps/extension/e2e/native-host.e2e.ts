// Loads the built extension (`pnpm build:e2e`) in Playwright's Chromium and talks to a stub native
// host. The browser profile and the host manifest live in the test's own temporary user-data
// directory (Chromium reads `<user-data-dir>/NativeMessagingHosts/`); nothing is written to a real
// browser profile. The development key pins the extension id, so the manifest is written before
// the browser starts.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BrowserContext,
  chromium,
  expect,
  type Page,
  test,
  type Worker,
} from "@playwright/test";
import { extensionIdFromKey, pemBody } from "../src/build-check.ts";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(here, "../.output/chrome-mv3-e2e");
const DEV_ID = extensionIdFromKey(
  pemBody(readFileSync(resolve(here, "../dev-public-key.txt"), "utf8")),
);

// A stub of SquurlNativeHost: length-prefixed JSON on stdin/stdout. `mode` (a file beside it)
// picks the answers; every message it receives is appended to `received.jsonl`.
const STUB = (node: string) => `#!${node}
const fs = require("fs");
const path = require("path");
const dir = __dirname;
let buf = Buffer.alloc(0);
function reply(obj) {
  const body = Buffer.from(typeof obj === "string" ? obj : JSON.stringify(obj));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
    const len = buf.readUInt32LE(0);
    const msg = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
    buf = buf.subarray(4 + len);
    fs.appendFileSync(path.join(dir, "received.jsonl"), JSON.stringify(msg) + "\\n");
    const mode = fs.readFileSync(path.join(dir, "mode"), "utf8").trim();
    if (mode === "crash") process.exit(3);
    if (mode === "silent") continue;
    if (mode === "slow-crash") { setTimeout(() => process.exit(3), 1500); continue; }
    if (msg.host === "status") {
      reply({ host: "status", app: mode === "closed" ? "closed" : "running", paired: true, spooled: 0 });
    } else if (mode === "running" && msg.command === "collections.list") {
      reply({ status: "ok", id: msg.id, result: { collections: [] } });
    } else if (mode === "running") {
      reply({ status: "ok", id: msg.id, result: { outcomes: [{ status: "added", index: 0, id: "itm_01JD3V0000000000000000000A" }] } });
    } else if (mode === "closed") {
      reply({ host: "queued", id: msg.id, entry: "01JD3T6W2K8M4N6P8Q0R2S4T6V" });
    } else if (mode === "wrong-id") {
      reply({ status: "ok", id: "x-someone-else", result: { outcomes: [{ status: "added", index: 0, id: "itm_01JD3V0000000000000000000A" }] } });
    } else if (mode === "lying") {
      reply({ status: "ok", id: msg.id, result: "<img src=x onerror=alert(1)>" });
    }
  }
});
`;

let context: BrowserContext;
let worker: Worker;
let root: string;

const setMode = (mode: string) => writeFileSync(join(root, "host", "mode"), mode);
const received = () =>
  readFileSync(join(root, "host", "received.jsonl"), "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
const badge = () =>
  worker.evaluate(async () => ({
    text: await chrome.action.getBadgeText({}),
    title: await chrome.action.getTitle({}),
  }));

type Hooks = {
  __squurlTestMenuClick(
    info: object,
    tabId: number | undefined,
    ms: number | undefined,
  ): Promise<{ text: string; title: string }>;
  __squurlTestStatus(): Promise<void>;
};
/** Runs the extension's real menu-click handler, optionally with a real tab. */
const menuClick = (kind: string, info: object, opts: { tabId?: number; ms?: number } = {}) =>
  worker.evaluate(([i, t, m]) => (globalThis as never as Hooks).__squurlTestMenuClick(i, t, m), [
    { menuItemId: `squurl-${kind}`, ...info },
    opts.tabId,
    opts.ms,
  ] as const);
const testStatus = () => worker.evaluate(() => (globalThis as never as Hooks).__squurlTestStatus());

const hostManifest = () => join(root, "profile", "NativeMessagingHosts", "com.squurl.host.json");

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "squurl-ext-e2e-"));
  const userData = join(root, "profile");
  mkdirSync(join(root, "host"));
  const hostPath = join(root, "host", "stub-host");
  writeFileSync(hostPath, STUB(process.execPath));
  chmodSync(hostPath, 0o755);
  writeFileSync(join(root, "host", "received.jsonl"), "");
  setMode("running");

  mkdirSync(join(userData, "NativeMessagingHosts"), { recursive: true });
  writeFileSync(
    hostManifest(),
    JSON.stringify({
      name: "com.squurl.host",
      description: "Squurl test host",
      path: hostPath,
      type: "stdio",
      allowed_origins: [`chrome-extension://${DEV_ID}/`],
    }),
  );

  await launch();
});

/** Starts the browser on this run's own profile, also a second time. */
async function launch(): Promise<void> {
  context = await chromium.launchPersistentContext(join(root, "profile"), {
    channel: "chromium",
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
}

test.afterAll(async () => {
  await context?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

test("the development key pins the id; only activeTab, contextMenus, nativeMessaging and storage", async () => {
  expect(new URL(worker.url()).host).toBe(DEV_ID);
  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  expect(manifest.permissions?.slice().sort()).toEqual([
    "activeTab",
    "contextMenus",
    "nativeMessaging",
    "storage",
  ]);
  expect(manifest.action?.default_popup).toBe("popup.html");
  // One more may be asked for, inside a press on Capture Whole Page, and is not there before.
  expect(manifest.optional_permissions).toEqual(["scripting"]);
  expect(await worker.evaluate(() => typeof chrome.scripting)).toBe("undefined");
  expect(manifest.host_permissions ?? []).toEqual([]);
  expect(manifest.content_scripts ?? []).toEqual([]);
  expect(manifest.externally_connectable).toBeUndefined();
  expect(manifest.web_accessible_resources).toBeUndefined();
});

test("no badge at rest, a brief check after a save, through real native messaging", async () => {
  setMode("running");
  await testStatus();
  expect(await badge()).toEqual({ text: "", title: "Squurl" });

  expect(
    await menuClick("image", {
      srcUrl: "https://cdn.example.com/a.png",
      pageUrl: "https://example.com/work",
    }),
  ).toEqual({ text: "✓", title: "Saved to Squurl" });
  const last = received().at(-1);
  expect(last.command).toBe("items.add");
  expect(last.params.inputs).toEqual([
    {
      kind: "url",
      url: "https://cdn.example.com/a.png",
      expect: "media",
      sourceUrl: "https://example.com/work",
    },
  ]);
  // Back to rest after about two seconds (generous bound: the machine may be loaded).
  await expect.poll(badge, { timeout: 20_000 }).toEqual({ text: "", title: "Squurl" });

  await menuClick("video", {
    srcUrl: "https://cdn.example.com/loop.mp4",
    pageUrl: "https://example.com/work",
  });
  expect(received().at(-1).params.inputs[0]).toEqual({
    kind: "url",
    url: "https://cdn.example.com/loop.mp4",
    expect: "media",
    sourceUrl: "https://example.com/work",
  });

  await menuClick("link", { linkUrl: "https://a.example/x", pageUrl: "https://example.com/w" });
  expect(received().at(-1).params.inputs[0]).toEqual({
    kind: "url",
    url: "https://a.example/x",
    sourceUrl: "https://example.com/w",
  });
});

test("app closed: the save is queued and still shows as saved; at rest there is no badge", async () => {
  setMode("closed");
  await testStatus();
  expect(await badge()).toEqual({ text: "", title: "Squurl" });
  expect(await menuClick("page", { pageUrl: "https://example.com/p" })).toEqual({
    text: "✓",
    title: "Saved. Squurl will add it as soon as it can.",
  });
});

test("a crashed, lying or silent host ends in a problem, never a hang", async () => {
  for (const mode of ["crash", "wrong-id", "lying"]) {
    setMode(mode);
    expect(await menuClick("page", { pageUrl: "https://example.com/p" }), mode).toEqual({
      text: "!",
      title: "Could not save. Try again.",
    });
  }
  setMode("silent");
  expect(await menuClick("page", { pageUrl: "https://example.com/p" }, { ms: 1500 })).toEqual({
    text: "!",
    title: "Could not save. Try again.",
  });

  // A click on the button asks for status again and clears the problem.
  setMode("running");
  await testStatus();
  expect(await badge()).toEqual({ text: "", title: "Squurl" });
});

test("hostile addresses never reach the host", async () => {
  setMode("running");
  const before = received().length;
  for (const url of ["javascript:alert(1)", "data:image/png;base64,AAAA", "file:///etc/passwd"]) {
    expect(await menuClick("image", { srcUrl: url, pageUrl: "https://example.com/" })).toEqual({
      text: "!",
      title: "Could not save this address.",
    });
  }
  expect(received().length).toBe(before);
});

// The positive case (a real right-click grants activeTab, so `tab.title` arrives) cannot be driven
// here: Playwright cannot open Chrome's native context menu, and only a real user gesture grants
// activeTab. This proves the rest: the real handler reads the real tab, and with no grant no
// title leaks. Title capping and placement are unit-tested in src/extension.test.ts.
test("a real tab without an activeTab grant gives no title; the save still goes", async () => {
  setMode("running");
  const ids = () =>
    worker.evaluate(async () => (await chrome.tabs.query({})).map((tab) => tab.id ?? -1));
  const before = await ids();
  const page = await context.newPage();
  await page.setContent("<title>Secret title</title>");
  const tabId = (await ids()).find((id) => !before.includes(id));
  expect(tabId).toBeDefined();
  const tab = await worker.evaluate((id) => chrome.tabs.get(id), tabId as number);
  expect(tab.title).toBeUndefined();

  expect(
    await menuClick("page", { pageUrl: "https://example.com/titled" }, { tabId: tabId as number }),
  ).toEqual({ text: "✓", title: "Saved to Squurl" });
  expect(received().at(-1).params.inputs).toEqual([
    {
      kind: "url",
      url: "https://example.com/titled",
      sourceUrl: "https://example.com/titled",
    },
  ]);
  await page.close();
});

test("a host that is not registered shows as not installed", async () => {
  const saved = readFileSync(hostManifest());
  rmSync(hostManifest());
  try {
    await testStatus();
    expect(await badge()).toEqual({
      text: "!",
      title: "Squurl is not installed, or has not been opened yet",
    });
  } finally {
    writeFileSync(hostManifest(), saved);
  }
});

// The popup against the stub host: what the session holds, Try again, hostile text.
const POPUP = `chrome-extension://${DEV_ID}/popup.html`;
type Stored = Record<string, Record<string, unknown> | undefined>;
const sessionNow = (): Promise<Stored> =>
  worker.evaluate(() => chrome.storage.session.get(null)) as Promise<Stored>;
const otherAreas = () =>
  worker.evaluate(async () => ({
    local: await chrome.storage.local.get(null),
    sync: await chrome.storage.sync.get(null),
  }));
const saves = () => received().filter((m) => m.command === "items.add");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });

test("the session holds only the last save: no credential, no content, no other storage area", async () => {
  setMode("running");
  await menuClick("image", {
    srcUrl: "https://cdn.example.com/one.png",
    pageUrl: "https://a.example/w",
  });
  const first = await sessionNow();
  console.log("session after a save:", JSON.stringify(first));
  setMode("crash");
  await menuClick("page", { pageUrl: "https://b.example/p" });
  const failed = await sessionNow();
  console.log("session after a failure:", JSON.stringify(failed));
  setMode("running");
  await menuClick("link", { linkUrl: "https://c.example/l", pageUrl: "https://d.example/" });
  const second = await sessionNow();
  console.log("session after a second save:", JSON.stringify(second));

  for (const items of [first, failed, second]) {
    expect(
      Object.keys(items).every((key) =>
        ["lastSave", "connection", "waiting", "places"].includes(key),
      ),
    ).toBe(true);
  }
  expect(first["lastSave"]).toMatchObject({ phase: "saved", kind: "image", name: "one.png" });
  expect(failed["lastSave"]).toMatchObject({ phase: "failed", kind: "page", reason: "unknown" });
  expect(Object.keys(second["lastSave"] ?? {}).sort()).toEqual([
    "address",
    // Where it went and its note, for the popup's line on why.
    "after",
    "at",
    "id",
    // The item the app saved it as, for Show in Squurl: an id, not content.
    "item",
    "kind",
    "name",
    "phase",
    "retry",
    "site",
  ]);
  expect(second["lastSave"]).toMatchObject({
    phase: "saved",
    kind: "link",
    name: "c.example/l",
    site: "d.example",
    address: "https://c.example/l",
    retry: { info: { linkUrl: "https://c.example/l", pageUrl: "https://d.example/" } },
  });
  expect(JSON.stringify(second)).not.toContain("one.png");
  expect(JSON.stringify(second)).not.toContain("b.example");
  expect(await otherAreas()).toEqual({ local: { pagePicture: true }, sync: {} });
});

test("Try again repeats the same save once on a double click and on a held Return", async () => {
  setMode("crash");
  const click = { srcUrl: "https://cdn.example.com/two.png", pageUrl: "https://a.example/w" };
  await menuClick("image", click);
  const original = saves().at(-1);
  const requests: string[] = [];
  context.on("request", (request) => requests.push(request.url()));
  const page = await context.newPage();
  await page.goto(POPUP);
  await expect(heading(page)).toHaveText("Could not save this image");
  await expect(page.getByRole("button", { name: "Try Again" })).toBeFocused();

  // A slow failure: the popup says Still saving… while the repeat runs.
  setMode("slow-crash");
  let before = saves().length;
  await page.getByRole("button", { name: "Try Again" }).dblclick();
  await expect(heading(page)).toHaveText("Still saving…");
  await expect(heading(page)).toHaveText("Could not save this image", { timeout: 20_000 });
  expect(saves().length).toBe(before + 1);
  const repeat = saves().at(-1);
  expect(repeat.params).toEqual(original.params);
  expect(repeat.id).not.toBe(original.id);

  // A fast failure: the replacement button is focused at once, so a held Return would reach it.
  setMode("crash");
  for (const press of ["dblclick", "held"] as const) {
    before = saves().length;
    const button = page.getByRole("button", { name: "Try Again" });
    await expect(button).toBeFocused();
    if (press === "dblclick") await button.dblclick();
    else {
      await page.keyboard.down("Enter");
      await expect(heading(page)).toHaveText("Could not save this image", { timeout: 20_000 });
      await expect.poll(() => saves().length, { timeout: 20_000 }).toBe(before + 1);
      for (let i = 0; i < 8; i += 1) await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    }
    await page.waitForTimeout(2000);
    await expect(heading(page)).toHaveText("Could not save this image");
    expect(saves().length, press).toBe(before + 1);
  }
  await page.close();
  expect(requests.filter((url) => !url.startsWith(`chrome-extension://${DEV_ID}/`))).toEqual([]);
});

test("Show in Squurl and Open Squurl act once on a double click and on a held Return", async () => {
  setMode("running");
  await menuClick("page", { pageUrl: "https://example.com/shown" });
  const asked = (host: string) => received().filter((m) => m.host === host).length;
  const requests: string[] = [];
  context.on("request", (request) => requests.push(request.url()));
  const page = await context.newPage();
  await page.goto(POPUP);
  await expect(heading(page)).toHaveText("Saved to Inbox");
  for (const [name, host] of [
    ["Show in Squurl", "show"],
    ["Open Squurl", "open"],
  ] as const) {
    // Open Squurl is offered while Squurl is closed (the stub host then answers no to both).
    if (host === "open") setMode("closed");
    for (const press of ["dblclick", "held"] as const) {
      await page.reload();
      const button = page.getByRole("button", { name });
      await expect(button).toBeEnabled();
      const before = asked(host);
      if (press === "dblclick") await button.dblclick();
      else {
        await button.focus();
        for (let i = 0; i < 8; i += 1) await page.keyboard.down("Enter");
        await page.keyboard.up("Enter");
      }
      await expect.poll(() => asked(host), { timeout: 20_000 }).toBe(before + 1);
      await page.waitForTimeout(1500);
      expect(asked(host), `${host}, ${press}`).toBe(before + 1);
    }
  }
  await page.close();
  expect(requests.filter((url) => !url.startsWith(`chrome-extension://${DEV_ID}/`))).toEqual([]);
});

test("hostile text in the popup is text only; Copy address copies exactly; Try again refuses again", async () => {
  setMode("running");
  const page = await context.newPage();
  await page.goto(POPUP);
  const name = `\u202Egnp.exe<img src=x onerror="document.title='owned'">\u200B${"n".repeat(2000)}`;
  const address = "javascript:document.title='owned'";
  await page.evaluate(
    ([n, a]) =>
      chrome.storage.session.set({
        lastSave: {
          id: "hostile",
          phase: "failed",
          kind: "image",
          name: n,
          site: `\u2067${"s".repeat(2000)}`,
          address: a,
          reason: "unsupported_url",
          at: Date.now(),
          retry: { info: { srcUrl: a, pageUrl: "data:text/html,<b>x</b>" } },
        },
      }),
    [name, address] as const,
  );
  await expect(heading(page)).toHaveText("Could not save this image");
  const row = page.locator(".it .a");
  await expect(row).toHaveAttribute("dir", "auto");
  const shown = (await row.textContent()) ?? "";
  expect(shown.startsWith(" gnp.exe<img") || shown.startsWith("gnp.exe<img")).toBe(true);
  expect(Array.from(shown).length).toBe(44);
  expect(shown).toContain("…");
  expect(shown).not.toMatch(/[\u202E\u2067\u200B]/);
  const markup = await page.evaluate(() =>
    Array.from(document.querySelectorAll("img, iframe, script:not([src])"), (n) => n.outerHTML),
  );
  expect(markup).toEqual([]);

  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (text: string) => {
        (globalThis as never as { copied: string }).copied = text;
      },
    });
  });
  await page.getByRole("button", { name: "Copy Address" }).click();
  expect(await page.evaluate(() => (globalThis as never as { copied: string }).copied)).toBe(
    address,
  );

  const before = saves().length;
  await page.getByRole("button", { name: "Try Again" }).click();
  await expect
    .poll(async () => (await sessionNow())["lastSave"]?.id !== "hostile", { timeout: 20_000 })
    .toBe(true);
  await expect(heading(page)).toHaveText("Could not save this image");
  expect((await sessionNow())["lastSave"]).toMatchObject({ reason: "unsupported_url" });
  expect(saves().length).toBe(before);
  expect(await page.title()).toBe("Squurl");
  expect(page.url()).toBe(POPUP);
  await page.close();
});

test("a worker stopped by the browser mid-save: the popup says the save did not finish", async () => {
  setMode("silent");
  const pending = menuClick("page", { pageUrl: "https://example.com/stopped" }).catch(
    () => "stopped",
  );
  await expect
    .poll(async () => (await sessionNow())["lastSave"]?.phase, { timeout: 20_000 })
    .toBe("saving");
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("ServiceWorker.enable");
  const restarted = context
    .waitForEvent("serviceworker", { timeout: 20_000 })
    .catch(() => undefined);
  await cdp.send("ServiceWorker.stopAllWorkers");
  expect(await pending).toBe("stopped");
  setMode("running");
  await page.goto(POPUP);
  worker = (await restarted) ?? context.serviceWorkers()[0] ?? worker;
  await expect(heading(page)).toHaveText("Could not save this page", { timeout: 20_000 });
  await expect(page.getByText("Squurl did not answer in time.")).toBeVisible();
  console.log("badge after the restart:", JSON.stringify(await badge()));
  await page.close();
});

test("the picture switch is on at first, and is all that is kept when Chrome closes", async () => {
  setMode("running");
  await menuClick("page", { pageUrl: "https://example.com/before-closing" });
  expect(Object.keys(await sessionNow())).toContain("lastSave");
  expect(await otherAreas()).toEqual({ local: { pagePicture: true }, sync: {} });
  let page = await context.newPage();
  await page.goto(POPUP);
  const name = "Add a picture of what the tab shows";
  let withPicture = page.getByRole("switch", { name });
  await expect(withPicture).toBeChecked();
  await expect(withPicture).toHaveAccessibleDescription(
    "Also when you choose Save Page to Squurl from the right-click menu.",
  );
  await withPicture.click();
  await expect(withPicture).not.toBeChecked();
  await expect.poll(async () => (await otherAreas()).local).toEqual({ pagePicture: false });
  // By the keyboard, as any switch.
  await withPicture.press("Space");
  await expect(withPicture).toBeChecked();
  await withPicture.press("Enter");
  await expect(withPicture).not.toBeChecked();
  await expect.poll(async () => (await otherAreas()).local).toEqual({ pagePicture: false });
  expect(await otherAreas()).toEqual({ local: { pagePicture: false }, sync: {} });

  await context.close();
  await launch();
  expect(await otherAreas()).toEqual({ local: { pagePicture: false }, sync: {} });
  expect((await sessionNow())["lastSave"]).toBeUndefined();
  page = await context.newPage();
  await page.goto(POPUP);
  withPicture = page.getByRole("switch", { name });
  await expect(withPicture).toBeVisible();
  await expect(withPicture).not.toBeChecked();

  // Nothing is shown before the switch is known, not even when a save asks for a new look.
  const slow = await context.newPage();
  await slow.addInitScript(() => {
    const get = chrome.storage.local.get.bind(chrome.storage.local) as (
      k: string,
    ) => Promise<object>;
    const late = (key: string) => new Promise((done) => setTimeout(() => done(get(key)), 700));
    Object.assign(chrome.storage.local, { get: late });
    const seen: unknown[] = [];
    Object.assign(globalThis, { seen });
    const look = () => {
      const row = document.getElementById("with-picture");
      if (row?.checkVisibility()) seen.push(row.ariaChecked);
      requestAnimationFrame(look);
    };
    look();
  });
  await slow.goto(POPUP);
  await worker.evaluate(() => chrome.storage.session.set({ waiting: 1 }));
  await expect(slow.getByRole("switch", { name })).toBeVisible();
  await expect(slow.getByRole("switch", { name })).not.toBeChecked();
  const seen = await slow.evaluate(() => (globalThis as never as { seen: unknown[] }).seen);
  expect(new Set(seen)).toEqual(new Set(["false"]));
  await slow.close();

  // What cannot be read is off, and so is what was lost.
  await worker.evaluate(() => chrome.storage.local.set({ pagePicture: "yes" }));
  await page.reload();
  await expect(withPicture).toBeVisible();
  await expect(withPicture).not.toBeChecked();
  await worker.evaluate(() => chrome.storage.local.clear());
  await page.reload();
  await expect(withPicture).toBeVisible();
  await expect(withPicture).not.toBeChecked();
  await page.close();
});
