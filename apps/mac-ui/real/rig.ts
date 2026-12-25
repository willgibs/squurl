// A walk's own Squurl: the built page in a headless browser, on the service the app itself runs
// (`squurl rpc --stdio --service`, as the conformance tests start it), over a scratch library.
//
// Everything lies in one new folder under /private/tmp, the home the service sees among it, and at
// the end of a walk, passed or failed, the folder, the service and whatever it started are gone; that
// is checked. A run that is killed leaves its folder and no process: the service ends with its input.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Browser,
  type BrowserContext,
  test as base,
  expect,
  type Page,
} from "@playwright/test";
import type { AddInput, Event, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient } from "@squurl/core-client";
import { Host, openPayload } from "../../../packages/api/conformance/adapters/stdio.ts";
import { Agent } from "./agent.ts";
import { sayWhatWasRefused } from "./refusals.ts";
import { Shell } from "./shell.ts";
import { sayWhichSizes } from "./sizes.ts";
import { spoiled } from "./spoil.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const SQUURL = join(ROOT, "native/.build/debug/squurl");
/** Pictures to bring in: the sample library's own. */
export const SAMPLES = join(ROOT, "apps/site/src/static/samples/full");
const ANSWER_MS = 60_000;

/** Only a debug build can be told where its socket is; another would reach the person's own Squurl. */
function requireDebugBuild(): void {
  if (!existsSync(SQUURL)) throw new Error(`${SQUURL} is not built: \`just real\` builds it`);
  if (!readFileSync(SQUURL).includes("SQUURL_SOCKET"))
    throw new Error(`${SQUURL} is no debug build: it would reach the real Squurl`);
}

export class Rig {
  /** Short, for a socket's path has at most 104 bytes. */
  readonly folder = mkdtempSync("/private/tmp/squurl-real-");
  readonly library = join(this.folder, "Real.squurllibrary");
  private readonly support = join(this.folder, "S");
  readonly shell: Shell;
  private host?: Host;
  private context?: BrowserContext;
  private window?: Page;
  private readonly agents: Agent[] = [];
  /** Every process that was started for the walk, by us or by one of ours. */
  private readonly pids = new Set<number>();
  private readonly errors: string[] = [];
  private client?: CoreClient;
  /** Who hears what the witness's session is told (`core`). */
  private readonly hearing = new Set<(event: Event) => void>();

  constructor(
    private readonly browser: Browser,
    engine: string,
  ) {
    this.shell = new Shell(
      this.library,
      async (envelope) => {
        const request = JSON.parse(envelope) as { id: string; command: string };
        const answer = await this.service.send("app", request, ANSWER_MS);
        return JSON.stringify(spoiled(request.command, answer));
      },
      engine === "webkit",
    );
  }

  private get service(): Host {
    if (!this.host) throw new Error("Squurl is not open");
    return this.host;
  }
  /** The window's page. */
  get page(): Page {
    if (!this.window) throw new Error("Squurl is not open");
    return this.window;
  }
  /**
   * What the core has, asked beside the page: a session of the app's own, so that what the window
   * shows is never the only witness.
   */
  get core(): CoreClient {
    if (!this.client) throw new Error("Squurl is not open");
    return this.client;
  }

  /** The child processes' environment: no setting of the person's own Squurl, and another home. */
  private environment(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    const own = Object.entries(process.env).filter(([key]) => !key.startsWith("SQUURL_"));
    return { ...Object.fromEntries(own), CFFIXED_USER_HOME: this.folder, ...extra };
  }

  /** Squurl opens: the service, then the window, which has drawn its first screen. */
  async open(): Promise<void> {
    const host = new Host(
      SQUURL,
      ["rpc", "--stdio", "--fake-fetch", "--library", this.library, "--service", this.support],
      this.environment(),
    );
    this.host = host;
    if (host.pid) this.pids.add(host.pid);
    host.onEvent = (session, event) => {
      if (session === "app") this.shell.tell(event);
      else for (const hear of this.hearing) hear(event);
    };
    for (const session of ["app", "witness"])
      await host.open(session, openPayload("Squurl", { kind: "app" }), ANSWER_MS);
    this.client = createCoreClient({
      send: (request) => host.send("witness", request, ANSWER_MS),
      subscribe: (hear) => {
        this.hearing.add(hear);
        return () => this.hearing.delete(hear);
      },
    });
    this.context = await this.browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
      timezoneId: "America/New_York",
    });
    const page = await this.context.newPage();
    page.on("pageerror", (error) => this.errors.push(`${error.message}\n${error.stack ?? ""}`));
    page.on("console", (line) => {
      // A card asks for its preview before there is one, and again once it is made.
      const early = line.location().url.includes("/media/");
      if (line.type() === "error" && !early) this.errors.push(line.text());
    });
    await page.addInitScript(sayWhatWasRefused);
    await page.addInitScript(sayWhichSizes);
    this.window = page;
    const before = this.shell.drawn.length;
    await this.shell.open(page);
    await expect
      .poll(() => this.shell.drawn.length, { message: "the page draws its first screen" })
      .toBeGreaterThan(before);
  }

  /** Squurl quits: the window, then the service. The library and the preferences stay. */
  async quit(): Promise<void> {
    if (this.window && !this.window.isClosed()) {
      const broken = await this.window
        .evaluate(() => (window as { __squurlCSPViolations?: string[] }).__squurlCSPViolations)
        .catch(() => undefined);
      this.errors.push(...(broken ?? []).map((what) => `against the content policy: ${what}`));
    }
    await this.context?.close();
    for (const pid of descendants([...this.pids])) this.pids.add(pid);
    await this.host?.close();
    this.window = undefined as never;
    this.context = undefined as never;
    this.host = undefined as never;
    this.client = undefined as never;
  }

  /** An agent app that was told to use Squurl, and has not asked for anything yet. */
  async agent(label: string, name: string): Promise<Agent> {
    const agent = new Agent(
      SQUURL,
      label,
      this.environment({ SQUURL_SOCKET: join(this.support, "run/core.sock") }),
    );
    this.agents.push(agent);
    if (agent.pid) this.pids.add(agent.pid);
    await agent.greet(name);
    return agent;
  }

  /** Ends everything, and says what should not have been. */
  async end(): Promise<void> {
    for (const agent of this.agents) await agent.close();
    await this.quit();
    await this.shell.close();
    rmSync(this.folder, { recursive: true, force: true });
    const { errors } = this;
    const { refused } = this.shell;
    const running = [...this.pids].filter(isRunning);
    const folder = existsSync(this.folder);
    expect({ errors, refused, running, folder }, "how the walk was left").toEqual({
      errors: [],
      refused: [],
      running: [],
      folder: false,
    });
  }
}

/** Adds these as another of Squurl's own ways in would, and fails unless every one is new. */
export async function added(rig: Rig, ...inputs: AddInput[]): Promise<ItemID[]> {
  const { outcomes } = await rig.core.call("items.add", { inputs });
  return outcomes.map((it) => {
    if (it.status !== "added") throw new Error(`not added: ${JSON.stringify(it)}`);
    return it.id;
  });
}

/** One of the sample pictures as an input, under a title of its own. */
export const picture = (name: string, title: string): AddInput => ({
  kind: "file",
  path: join(SAMPLES, `${name}.webp`),
  title,
});

/** What these processes have started, and what those have. */
function descendants(pids: number[]): number[] {
  const all = execFileSync("/bin/ps", ["-axo", "pid=,ppid="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/ +/).map(Number) as [pid: number, parent: number]);
  const found = [...pids];
  for (const pid of found) found.push(...all.filter(([, of]) => of === pid).map(([it]) => it));
  return found.slice(pids.length);
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A test with a Squurl of its own, open on an empty library. */
export const test = base.extend<{ squurl: Rig }>({
  squurl: async ({ browser, browserName }, use) => {
    requireDebugBuild();
    const rig = new Rig(browser, browserName);
    try {
      await rig.open();
      await use(rig);
    } finally {
      await rig.end();
    }
  },
});
export { expect };
