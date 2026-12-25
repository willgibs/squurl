// Runs scenarios against the real core headless, over standard input and output.
//
// One process serves one library (the store holds an exclusive lock per library) and
// multiplexes sessions, one per scenario client. The command line is
//   squurl rpc --stdio --library <dir> --fake-fetch
// and it creates the library when <dir> does not exist. It is a development and test host
// (debug builds only).
//
// Framing: one UTF-8 line per message. Each line starts with a verb and a session tag
// ([A-Za-z0-9_-]{1,64}), then a space and a JSON payload where the verb has one:
//
//   > open <session> {"name": ..., "kind": ..., "scopes": [...], "id"?: "cli_...",
//                     "allowedCommands"?: [...], "fileRoots"?: [...]}
//   < opened <session> {"clientId": "cli_..."}     or   < failed <session> <ApiError>
//   > req <session> <RequestEnvelope>
//   < res <session> <ResponseEnvelope>            responses come in any order; match by id
//   < evt <session> <Event>
//   > idle <session>
//   < idle <session> {"idle": true}              once ingest has nothing queued or running
//   > close <session>
//   < closed <session>
//
// `id`, `allowedCommands` and `fileRoots` are host-only session options (no client can set
// them over the wire); without an id the host derives one that is stable for the process.
// Nothing else goes to stdout; logs go to stderr. Closing stdin waits for requests in
// flight, closes the library and ends the process.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Event, ResponseEnvelope } from "../../generated/types.gen.ts";
import { makeGivenFolders } from "../given-folders.ts";
import type { Adapter, ClientSpec } from "../runner.ts";

export interface StdioOptions {
  /** The executable, such as native/.build/debug/squurl. */
  command: string;
  /** Arguments for one library; the default is the command line documented above. */
  args?: (library: string) => string[];
  /** Per-request timeout. Default 15 s. */
  timeoutMs?: number;
}

const ALL = ["read", "add", "organize", "canvas", "settings", "destroy"];

export function defaultArgs(library: string): string[] {
  // --fake-fetch: url downloads go to the reserved-host fake, never the network (README,
  // "Fetching a url input").
  return ["rpc", "--stdio", "--library", library, "--fake-fetch"];
}

/** The open-session payload for a scenario client. */
export function openPayload(client: string, spec: ClientSpec): Record<string, unknown> {
  const kind = spec.kind ?? "app";
  return {
    name: spec.name ?? client,
    kind,
    scopes: spec.scopes ?? (kind === "app" ? ALL : ["read", "add", "organize"]),
  };
}

export class Host {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<string, (r: ResponseEnvelope) => void>();
  private readonly opening = new Map<string, (ok: boolean, detail: string) => void>();
  private stderr = "";
  /** Events received per session, in order. */
  readonly events = new Map<string, Event[]>();
  /** Hears each of them as it comes, for a host that passes them on (apps/mac-ui/real). */
  onEvent?: (session: string, event: Event) => void;

  constructor(command: string, args: string[], env?: NodeJS.ProcessEnv) {
    this.child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], ...(env ? { env } : {}) });
    // A host that died (or was killed after a time-out) fails the step instead of the run.
    this.child.stdin.on("error", (error) => {
      this.stderr = `${this.stderr}\nstdin: ${error.message}`.slice(-4000);
    });
    this.child.stderr.on("data", (d: Buffer) => {
      this.stderr = (this.stderr + d.toString()).slice(-4000);
    });
    createInterface({ input: this.child.stdout }).on("line", (line) => this.receive(line));
  }

  /** The process, for whoever checks that it has ended. */
  get pid(): number | undefined {
    return this.child.pid;
  }

  private receive(line: string): void {
    const first = line.indexOf(" ");
    const second = line.indexOf(" ", first + 1);
    const verb = line.slice(0, first);
    const session = second < 0 ? line.slice(first + 1) : line.slice(first + 1, second);
    const payload = second < 0 ? "" : line.slice(second + 1);
    switch (verb) {
      case "res": {
        const response = JSON.parse(payload) as ResponseEnvelope;
        const key = `${session} ${response.id}`;
        this.pending.get(key)?.(response);
        this.pending.delete(key);
        break;
      }
      case "opened":
      case "failed":
        this.opening.get(session)?.(verb === "opened", payload);
        this.opening.delete(session);
        break;
      case "evt": {
        let list = this.events.get(session);
        if (!list) {
          list = [];
          this.events.set(session, list);
        }
        const event = JSON.parse(payload) as Event;
        list.push(event);
        this.onEvent?.(session, event);
        break;
      }
      // "closed" needs nothing.
    }
  }

  private write(line: string): void {
    this.child.stdin.write(`${line}\n`);
  }

  open(session: string, payload: Record<string, unknown>, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.opening.delete(session);
        reject(new Error(`session ${session} did not open in ${timeoutMs} ms; ${this.stderr}`));
      }, timeoutMs);
      this.opening.set(session, (ok, detail) => {
        clearTimeout(timer);
        if (ok) resolve();
        else reject(new Error(`session ${session} refused: ${detail}`));
      });
      this.write(`open ${session} ${JSON.stringify(payload)}`);
    });
  }

  send(session: string, request: { id: string }, timeoutMs: number): Promise<ResponseEnvelope> {
    // Encoded before the clock starts: the limit is for the core's reply, and encoding a request
    // of tens of megabytes on a busy machine is the runner's time, not the core's.
    const line = `req ${session} ${JSON.stringify(request)}`;
    return new Promise((resolve, reject) => {
      const key = `${session} ${request.id}`;
      const timer = setTimeout(() => {
        this.pending.delete(key);
        reject(new Error(`no reply to ${request.id} in ${timeoutMs} ms; stderr: ${this.stderr}`));
      }, timeoutMs);
      this.pending.set(key, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      this.write(line);
    });
  }

  /** Closes one session (`close <session>`); its events stay readable. */
  end(session: string): void {
    this.write(`close ${session}`);
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.child.exitCode !== null) return resolve();
      this.child.once("exit", () => resolve());
      this.child.stdin.end();
      setTimeout(() => this.child.kill(), 5000).unref();
    });
  }
}

/** Scenario client keys are used as session tags, so they must fit the tag pattern. */
function tag(client: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(client)) throw new Error(`client name ${client} is not a tag`);
  return client;
}

export function stdioAdapter(options: StdioOptions): Adapter {
  const args = options.args ?? defaultArgs;
  const timeout = options.timeoutMs ?? 15_000;
  return {
    name: "stdio",
    async open(clients) {
      const dir = mkdtempSync(join(tmpdir(), "squurl-conformance-"));
      const library = join(dir, "Conformance.squurllibrary");
      // --fake-clock: the file holds milliseconds the core adds to the time (advanceDays).
      const clock = join(dir, "clock");
      let offset = 0;
      const given = join(dir, "Given");
      makeGivenFolders(given);
      const host = new Host(options.command, [...args(library), "--fake-clock", clock]);
      try {
        // The app first, as in the real app; the first open waits for the library to be created.
        const ordered = Object.entries(clients).sort(([a], [b]) =>
          a === "app" ? -1 : b === "app" ? 1 : 0,
        );
        for (const [name, spec] of ordered) {
          await host.open(tag(name), openPayload(name, spec), name === "app" ? 30_000 : timeout);
        }
      } catch (error) {
        await host.close();
        rmSync(dir, { recursive: true, force: true });
        throw error;
      }
      return {
        given,
        send(client, request) {
          if (!(client in clients)) throw new Error(`no client ${client}`);
          return host.send(tag(client), request, timeout);
        },
        async advanceClock(ms) {
          offset += ms;
          writeFileSync(clock, String(offset));
        },
        events(client) {
          return host.events.get(tag(client)) ?? [];
        },
        async disconnect(client) {
          if (!(client in clients)) throw new Error(`no client ${client}`);
          host.end(tag(client));
        },
        async close() {
          await host.close();
          rmSync(dir, { recursive: true, force: true });
        },
      };
    },
  };
}
