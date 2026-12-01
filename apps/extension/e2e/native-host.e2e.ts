// Loads the built extension (`pnpm build:e2e`) in Playwright's Chromium and talks to a stub native
// host. The browser profile and the host manifest live in the test's own temporary user-data
// directory (Chromium reads `<user-data-dir>/NativeMessagingHosts/`); nothing is written to a real
// browser profile. The development key pins the extension id, so the manifest is written before
// the browser starts.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, chromium, expect, test, type Worker } from "@playwright/test";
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
    if (msg.host === "status") {
      reply({ host: "status", app: mode === "closed" ? "closed" : "running", paired: true, spooled: 0 });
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

  context = await chromium.launchPersistentContext(userData, {
    channel: "chromium",
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
});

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
    title: "Saved. Squurl will add it when it next opens.",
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
