// Loads the built extension (`pnpm build:e2e`) in Playwright's Chromium and talks to a stub native
// host. The host manifest lives inside the test's own temporary user-data directory; nothing is
// written to a real browser profile.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, chromium, expect, test, type Worker } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(here, "../.output/chrome-mv3-e2e");

// A stub of SquurlNativeHost: length-prefixed JSON on stdin/stdout. `mode` (a file beside it)
// picks the answers; every message it receives is appended to `received.jsonl`.
const STUB = (node: string) => `#!${node}
const fs = require("fs");
const path = require("path");
const dir = __dirname;
let buf = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
    const len = buf.readUInt32LE(0);
    const msg = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
    buf = buf.subarray(4 + len);
    fs.appendFileSync(path.join(dir, "received.jsonl"), JSON.stringify(msg) + "\\n");
    const mode = fs.readFileSync(path.join(dir, "mode"), "utf8").trim();
    let reply;
    if (msg.host === "status") {
      reply = mode === "running"
        ? { host: "status", app: "running", paired: true, spooled: 0 }
        : { host: "status", app: "closed", paired: true, spooled: 0 };
    } else if (mode === "running") {
      reply = { status: "ok", id: msg.id, result: { outcomes: [{ status: "added", index: 0, id: "itm_01JD3V0000000000000000000A" }] } };
    } else {
      reply = { host: "queued", id: msg.id, entry: "01JD3T6W2K8M4N6P8Q0R2S4T6V" };
    }
    const body = Buffer.from(JSON.stringify(reply));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length, 0);
    process.stdout.write(Buffer.concat([head, body]));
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

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "squurl-ext-e2e-"));
  const userData = join(root, "profile");
  mkdirSync(join(root, "host"));
  const hostPath = join(root, "host", "stub-host");
  writeFileSync(hostPath, STUB(process.execPath));
  chmodSync(hostPath, 0o755);
  writeFileSync(join(root, "host", "received.jsonl"), "");
  setMode("running");

  context = await chromium.launchPersistentContext(userData, {
    channel: "chromium",
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;

  // Chrome reads host manifests from <user-data-dir>/NativeMessagingHosts.
  mkdirSync(join(userData, "NativeMessagingHosts"), { recursive: true });
  writeFileSync(
    join(userData, "NativeMessagingHosts", "com.squurl.host.json"),
    JSON.stringify({
      name: "com.squurl.host",
      description: "Squurl test host",
      path: hostPath,
      type: "stdio",
      allowed_origins: [`chrome-extension://${id}/`],
    }),
  );
});

test.afterAll(async () => {
  await context?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

test("manifest asks only for contextMenus and nativeMessaging", async () => {
  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  expect(manifest.permissions?.slice().sort()).toEqual(["contextMenus", "nativeMessaging"]);
  expect(manifest.host_permissions ?? []).toEqual([]);
  expect(manifest.content_scripts ?? []).toEqual([]);
  expect(manifest.externally_connectable).toBeUndefined();
});

test("status and saves reach the stub host through real native messaging", async () => {
  setMode("running");
  await worker.evaluate(() =>
    (globalThis as never as { __squurlTestStatus(): Promise<void> }).__squurlTestStatus(),
  );
  expect(await badge()).toMatchObject({ text: "OK", title: "Squurl: connected." });

  await worker.evaluate(() =>
    (
      globalThis as never as { __squurlTestSave(k: string, i: object, t: string): Promise<void> }
    ).__squurlTestSave(
      "image",
      { srcUrl: "https://cdn.example.com/a.png", pageUrl: "https://example.com/work" },
      "Work",
    ),
  );
  expect(await badge()).toMatchObject({ text: "OK", title: "Squurl: saved." });
  const last = received().at(-1);
  expect(last.command).toBe("items.add");
  expect(last.params.inputs[0]).toEqual({
    kind: "url",
    url: "https://cdn.example.com/a.png",
    sourceUrl: "https://example.com/work",
    sourceTitle: "Work",
  });

  // App closed: the host queues the save.
  setMode("closed");
  await worker.evaluate(() =>
    (
      globalThis as never as { __squurlTestSave(k: string, i: object, t: string): Promise<void> }
    ).__squurlTestSave("page", { pageUrl: "https://example.com/p" }, "P"),
  );
  expect(await badge()).toMatchObject({ text: "WAIT" });
});

test("a host that is not registered shows as not installed", async () => {
  // Same browser, a host name nothing has registered: temporarily remove the manifest.
  const manifest = join(root, "profile", "NativeMessagingHosts", "com.squurl.host.json");
  const saved = readFileSync(manifest);
  rmSync(manifest);
  try {
    await worker.evaluate(() =>
      (globalThis as never as { __squurlTestStatus(): Promise<void> }).__squurlTestStatus(),
    );
    expect(await badge()).toMatchObject({ text: "NO" });
  } finally {
    writeFileSync(manifest, saved);
  }
});
