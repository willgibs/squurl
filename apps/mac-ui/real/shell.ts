// What stands in for the Mac app around its page: a browser has no window of ours, no message
// handler and no `squurl-media:`. This is the one thing made for the test, so it is small, and what
// can be the app's own is: the page is the built one, the script that gives it `window.squurlBridge`
// and its content policy are read out of the Swift that ships them, and every core request goes to
// the real service as it came.
//
// Made here:
// - the message handler that script talks to (`answer`): `core.request` passes through, a few
//   `shell.` commands are answered as BRIDGE.md has them, and every other one is refused and kept in
//   `refused`, which a walk has to expect;
// - the media address: WebKit asks no test for a scheme it does not know, so the built files are
//   served with the scheme changed for this server's address, and a file is found in the library by
//   item and variant, as `MediaLocator` finds it. A page of a PDF, which the app draws itself, is not
//   there, nor is what a collection file that is looked around in holds.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, type Locator, type Page } from "@playwright/test";
import { spoiledPreview } from "./spoil.ts";

/**
 * The words of ours that the walks look for: all of them, so that one that is renamed is one line
 * here. A walk finds everything else by its role, its address or what the person gave it.
 */
const WORDS = {
  add: "Add",
  addDetail: "Add a Detail",
  addToCollection: "Add to Collection",
  allow: "Allow",
  bringIn: "Bring In",
  bringInFolder: "Bring In a Folder…",
  close: "Close",
  done: "Done",
  keep: "Keep",
  keepChange: "Keep Change",
  mayAdd: "Add",
  mayOrganize: "Organize",
  /** Of the one detail in the walk: each row says whose its button is. */
  moreForTheRail: "More for “The rail”",
  oldestFirst: "Oldest First",
  remove: "Remove",
  removeAll: "Remove All…",
  removeDetail: "Remove Detail",
  restore: "Restore",
  saveHere: "Save New Items Here",
  savePicture: "Save Picture",
  searchName: "Name of the search",
  sort: "Sort Into Collections",
  take: "Take…",
  turnOnAgents: "Turn On Agents",
  undo: "Undo",
  view: "View",
} as const;

/** The control called by one of our own words; one that is not found names this list. */
export function ours(
  within: Page | Locator,
  role: Parameters<Page["getByRole"]>[0],
  word: keyof typeof WORDS,
): Locator {
  const name = WORDS[word];
  return within
    .getByRole(role, { name, exact: true })
    .describe(`the ${role} “${name}” (WORDS.${word} in apps/mac-ui/real/shell.ts)`);
}

/**
 * Lets an app in that asks. The question takes no press in its first half second, which could be meant
 * for what it came over, so it is pressed again for as long as it stands; it goes once the core knows.
 */
export async function letIn(question: Locator): Promise<void> {
  const allow = ours(question, "button", "allow");
  await expect(async () => {
    if (await allow.isVisible()) await allow.click({ timeout: 1000 });
    await expect(question).toHaveCount(0, { timeout: 1000 });
  }).toPass();
}

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DIST = join(ROOT, "apps/mac-ui/dist");
const MEDIA = "squurl-media://";
const SWIFT = join(ROOT, "native/Sources/SquurlShell");

/** One piece of the app's Swift, by what stands around it. */
function fromSwift(file: string, around: RegExp): string {
  const found = around.exec(readFileSync(join(SWIFT, file), "utf8"))?.[1];
  if (!found) throw new Error(`${file} no longer holds ${around}: apps/mac-ui/real reads it there`);
  return found;
}

const bridgeScript = () =>
  fromSwift("Bridge/BridgeScript.swift", /static let source = #"""\n([\s\S]*?)\n\s*"""#/);

/** The page's own origin serves the media here, which every `'self'` in the policy covers. */
const contentPolicy = () =>
  [
    ...fromSwift(
      "Schemes/AppSchemeHandler.swift",
      /static let bundledInterface = \[\n([\s\S]*?)\n\s*\]/,
    ).matchAll(/"(.*)"/g),
  ]
    .map((m) => (m[1] ?? "").replace("\\(ShellScheme.media):", "").replace(/ +/g, " "))
    .join("; ");

const TYPES: Record<string, string> = {
  ".css": "text/css",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".json": "application/json",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const LATE_MS = 1500;

/** What a build without the update feed answers. */
const NO_UPDATES = {
  phase: "off",
  reason: "not-set-up",
  automatic: false,
  current: "1.0.0",
  available: null,
  lastChecked: null,
  error: null,
  noteDismissed: false,
  updatedFrom: null,
};

/** Paths a person would have given: chosen in the system's panel, dropped, or pasted. Each is asked for once. */
interface Given {
  files: string[];
  folders: string[];
  dropped: string[];
  /** Files the app made of what was on the clipboard, which it keeps until they are released. */
  pasted: string[];
}

export class Shell {
  /** Commands the page sent that this stand-in has no answer for. */
  readonly refused: string[] = [];
  /** The kinds of first screen the page said it has drawn, one for each time it was opened. */
  readonly drawn: string[] = [];
  readonly given: Given = { files: [], folders: [], dropped: [], pasted: [] };
  /** Those of `given.pasted` that the page has let go of. */
  readonly released: string[] = [];
  /** The menu bar's items as the page last described them, by the command each runs. */
  private menu = new Map<string, { enabled: boolean }>();
  /** A built file whose name matches comes `LATE_MS` after it is asked for, as on a slow start. */
  late: RegExp | null = null;
  /** `preferences.json`, which outlives the page. */
  private readonly preferences: Record<string, string> = {};
  private readonly pngs = new Map<string, Promise<Buffer>>();
  private server?: Server;
  private origin = "";
  private page?: Page;
  private waiting: [event: string, payload: string][] = [];
  private delivering = false;

  constructor(
    private readonly library: string,
    /** A request envelope to the service, on the app's own session, and its answer. */
    private readonly core: (envelope: string) => Promise<string>,
    /** Whether the browser shows HEIC, as the app's web view does and Chromium does not. */
    private readonly heic: boolean,
  ) {}

  /** Opens the app's page, as the app does at its start, and waits for its first screen. */
  async open(page: Page): Promise<void> {
    await this.serve();
    this.page = page;
    this.menu.clear();
    await page.exposeFunction("squurlShellStandIn", (message: { cmd: string; payload: string }) =>
      this.answer(message.cmd, message.payload).then(
        (reply) => ({ reply }),
        (error: Error) => ({ error: error.message }),
      ),
    );
    await page.addInitScript(`
      window.webkit = { messageHandlers: { squurl: { postMessage: (message) =>
        window.squurlShellStandIn(message).then(({ reply, error }) => {
          if (error !== undefined) throw new Error(error);
          return reply;
        }) } } };
      ${bridgeScript()}`);
    await page.goto(this.origin);
  }

  /** One of the core's events, for the page. */
  tell(event: unknown): void {
    this.waiting.push(["core.event", JSON.stringify(event)]);
    void this.deliver();
  }

  /** Chooses an item of the menu bar as soon as the page lets it be chosen. */
  async choose(command: string): Promise<void> {
    await expect
      .poll(() => this.menu.get(command)?.enabled, `${command} can be chosen in the menu bar`)
      .toBe(true);
    this.say("shell.menuCommand", { command });
  }

  /** One of the shell's own events, as BRIDGE.md has them. */
  say(event: string, payload: unknown): void {
    this.waiting.push([event, JSON.stringify(payload)]);
    void this.deliver();
  }

  /** The app hands events over a frame at a time, in their order; here as fast as the page takes them. */
  private async deliver(): Promise<void> {
    if (this.delivering) return;
    this.delivering = true;
    while (this.waiting.length > 0 && this.page && !this.page.isClosed()) {
      const batch = JSON.stringify(this.waiting.splice(0));
      await this.page
        .evaluate((b) => {
          (window.squurlBridge as unknown as { _deliver(batch: string): void })._deliver(b);
        }, batch)
        .catch(() => {}); // The page goes, or is loaded again: what was under way is dropped there too.
    }
    this.delivering = false;
  }

  /** The reply to one message of the page's, or an error whose message is the wire's own. */
  private async answer(command: string, payload: string): Promise<string> {
    const said = JSON.parse(payload) as Record<string, unknown>;
    const paths = (given: string[], folders: string[]) =>
      JSON.stringify({ paths: given, release: null, ...(folders.length ? { folders } : {}) });
    switch (command) {
      case "core.request":
        return this.core(payload);
      case "shell.info":
        return JSON.stringify({ sampleLibrary: false, macOS: "26.0" });
      case "shell.loadPreferences":
        return JSON.stringify({ values: this.preferences });
      case "shell.setPreference": {
        const { key, value } = said as { key: string; value: string | null };
        if (value === null) delete this.preferences[key];
        else this.preferences[key] = value;
        return "{}";
      }
      case "shell.firstFrame":
        this.drawn.push(String(said.screen));
        return "null";
      case "shell.chooseFiles":
        return paths(this.given.files.splice(0), []);
      case "shell.chooseFolders": {
        const folders = this.given.folders.splice(0);
        return paths(folders, folders);
      }
      case "shell.takeDrop": {
        const dropped = this.given.dropped.splice(0);
        return paths(
          dropped,
          dropped.filter((path) => statSync(path).isDirectory()),
        );
      }
      case "shell.pasteFiles": {
        const [pasted] = this.given.pasted.splice(0);
        return JSON.stringify({ paths: pasted ? [pasted] : [], release: pasted ?? null });
      }
      case "shell.releasePasted":
        this.released.push(String(said.release));
        return "null";
      case "shell.takeOpened":
        return paths([], []);
      case "shell.takeLibrary":
        return JSON.stringify({ path: null });
      case "shell.defaultApp":
        return JSON.stringify({ name: "Preview" });
      case "shell.updateState":
        return JSON.stringify(NO_UPDATES);
      case "shell.libraryMended":
        return JSON.stringify({ leftOut: false });
      case "shell.setMenuItems": {
        const { items } = said as { items: { command: string; enabled: boolean }[] };
        this.menu = new Map(items.map((item) => [item.command, item]));
        return "null";
      }
      // Sent and forgotten: the window's buttons and the look are the Mac's.
      case "shell.setTextSize":
      case "shell.setAppearance":
      case "shell.setWindowButtons":
      case "shell.hideWindowButtons":
      case "shell.presentingBoard":
      case "shell.moveWindow":
        return "null";
      default:
        this.refused.push(command);
        throw new Error(JSON.stringify({ code: "unavailable", message: `no ${command} here` }));
    }
  }

  private async serve(): Promise<void> {
    if (this.server) return;
    const policy = contentPolicy();
    if (!readdirSync(join(DIST, "assets")).some((f) => this.read(join(DIST, "assets", f)).asks))
      throw new Error(`the built page no longer asks for ${MEDIA}: see the top of real/shell.ts`);
    const server = createServer((request, response) => {
      const path = decodeURIComponent(new URL(request.url ?? "/", "http://page").pathname);
      const send = (status: number, type = "text/plain", body: string | Buffer = "") =>
        response
          .writeHead(status, { "content-type": type, "content-security-policy": policy })
          .end(body);
      const media = /^\/media\/([^/.]+)\/([^/]+)$/.exec(path);
      if (media) {
        this.media(media[1] ?? "", media[2] ?? "").then(
          (file) => (file ? send(200, file.type, spoiledPreview(file.body)) : send(404)),
          (error) => send(500, "text/plain", String(error)),
        );
        return;
      }
      const file = join(DIST, path === "/" ? "index.html" : path);
      if (path.includes("..") || !existsSync(file)) return void send(404);
      const answer = () => send(200, TYPES[extname(file)], this.read(file).body);
      if (this.late?.test(path)) setTimeout(answer, LATE_MS);
      else answer();
    });
    this.server = server;
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    this.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  }

  /** A built file, asking for media where this server has it. */
  private read(file: string): { body: string | Buffer; asks: boolean } {
    if (extname(file) !== ".js") return { body: readFileSync(file), asks: false };
    const text = readFileSync(file, "utf8");
    return { body: text.replaceAll(MEDIA, this.origin), asks: text.includes(MEDIA) };
  }

  private async media(id: string, variant: string) {
    const file = variant === "original" ? this.original(id) : this.derived(id, variant);
    if (!file) return undefined;
    if (extname(file) !== ".heic" || this.heic)
      return { type: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file) };
    const png =
      this.pngs.get(file) ?? asPNG(file, join(this.library, "..", `${id}-${variant}.png`));
    this.pngs.set(file, png);
    return { type: "image/png", body: await png };
  }

  private derived(id: string, variant: string): string | undefined {
    const folder = join(this.library, "derived", id.slice(-2), id);
    return ["heic", "png", "jpg"]
      .map((ext) => join(folder, `${variant}.${ext}`))
      .find((file) => existsSync(file));
  }

  private original(id: string): string | undefined {
    const folder = join(this.library, "originals");
    const name = readdirSync(folder, { recursive: true, encoding: "utf8" }).find((file) =>
      file.includes(`--${id}.`),
    );
    return name && join(folder, name);
  }

  async close(): Promise<void> {
    const { server } = this;
    if (!server) return;
    server.closeAllConnections();
    await new Promise((closed) => server.close(closed));
  }
}

async function asPNG(heic: string, png: string): Promise<Buffer> {
  await promisify(execFile)("/usr/bin/sips", ["-s", "format", "png", heic, "--out", png]);
  return readFileSync(png);
}
