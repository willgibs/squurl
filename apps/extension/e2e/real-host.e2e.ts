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
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, chromium, expect, test, type Worker } from "@playwright/test";
import { extensionIdFromKey, pemBody } from "../src/build-check.ts";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(here, "../.output/chrome-mv3-e2e");
const binDir = resolve(here, "../../../native/.build/debug");
const HOST = join(binDir, "SquurlNativeHost");
const SQUURL = join(binDir, "squurl");
const DEV_ID = extensionIdFromKey(
  pemBody(readFileSync(resolve(here, "../dev-public-key.txt"), "utf8")),
);
const origin = (id: string) => `chrome-extension://${id}/`;
const IMAGE = "https://media.squurl.test/image.png"; // served by `--fake-fetch`, never the network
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
  }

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
        if (found === undefined) return false;
        clearTimeout(timer);
        this.waiters.delete(check);
        done(found);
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
/** Every item in the library, read on the app session. */
async function items(): Promise<{ id: string; kind: string; sourceUrl?: string }[]> {
  const live = service as Service;
  const query = await live.app("items.query", { limit: 500 });
  const ids = query.rows.map((row: unknown[]) => row[0]);
  return ids.length === 0 ? [] : (await live.app("items.get", { ids })).items;
}
const saved = { text: "✓", title: "Saved to Squurl" };
const queued = { text: "✓", title: "Saved. Squurl will add it when it next opens." };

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

  service = await Service.start(base, support);
  // As the app does when the extension is turned on: the `extension` client and its token, and
  // the development origin on the list the host reads.
  await service.app("clients.create", {
    kind: "extension",
    label: "extension",
    name: "Browser extension",
    scopes: ["read", "add"],
    setup: "extension",
  });
  writeFileSync(
    join(support, "credentials", "extension-origins.json"),
    JSON.stringify({ v: 1, origins: [origin(DEV_ID)] }),
    { mode: 0o600 },
  );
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

  const both = `${extensionDir},${otherDir}`;
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    env: env as Record<string, string>,
    args: [`--disable-extensions-except=${both}`, `--load-extension=${both}`],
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
  await service?.stop();
  if (base) rmSync(base, { recursive: true, force: true });
});

test("(d) status as the button asks it: running, paired, this library, nothing spooled", async () => {
  expect(await rawStatus(dev)).toEqual({
    host: "status",
    app: "running",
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

  const library = await items();
  expect(library).toHaveLength(3);
  expect(library).toContainEqual(
    expect.objectContaining({ kind: "image", sourceUrl: "https://example.com/work" }),
  );
  expect(library).toContainEqual(
    expect.objectContaining({ sourceUrl: "https://example.com/page" }),
  );
  expect(spooled()).toEqual([]);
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

test("(b) with nothing listening the save is queued in this run's Inbox", async () => {
  await service?.stop();
  service = undefined;
  expect(await rawStatus(dev)).toEqual({
    host: "status",
    app: "closed",
    paired: true,
    spooled: 0,
  });
  expect(await menuClick(dev, "page", { pageUrl: "https://example.com/queued" })).toEqual(queued);
  expect(spooled()).toHaveLength(1);
  expect(await rawStatus(dev)).toMatchObject({ app: "closed", spooled: 1 });

  // The refused extension cannot spool either.
  expect(await menuClick(other, "page", { pageUrl: "https://example.com/refused" })).toEqual({
    text: "!",
    title: "Could not save. Try again.",
  });
  expect(spooled()).toHaveLength(1);
});

// Known gap, in native code: the debug service host (`squurl rpc --service`, ServiceHost.swift)
// never starts its InboxImporter and answers every source's client with nil, so it cannot import
// the spool; the app's AppService does both. `test.fail` turns loud once the rig imports.
test("(b) once the service starts, the queued entry is imported", async () => {
  test.fail(true, "squurl rpc --service does not run the Inbox importer (native ServiceHost)");
  service = await Service.start(base, support);
  await expect
    .poll(async () => (await items()).map((item) => item.sourceUrl), { timeout: 20_000 })
    .toContain("https://example.com/queued");
  expect(spooled()).toEqual([]);
});
