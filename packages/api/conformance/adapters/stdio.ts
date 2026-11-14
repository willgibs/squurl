// Runs scenarios against the real core headless, over standard input and output.
//
// Framing: newline-delimited JSON, UTF-8. The client writes one RequestEnvelope per line; the core
// writes one line per response (a ResponseEnvelope, which has "status") or event (an Event, which
// has "event"). Responses may come in any order and are matched by id. Nothing else goes to
// stdout; logs go to stderr. Closing stdin ends the process.
//
// Each scenario gets a fresh, empty library in a temporary directory, and each scenario client is
// its own process. The command line is up to the core lane; the default assumed here is
//   squurl rpc --stdio --library <dir> --client-name <name> --client-kind <kind> --scopes <a,b,...>
// where the first process creates the library when <dir> does not exist yet.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { ResponseEnvelope } from "../../generated/types.gen.ts";
import type { Adapter, ClientSpec } from "../runner.ts";

export interface StdioOptions {
  /** The executable, such as native/.build/debug/squurl. */
  command: string;
  /** Arguments for one client; the default is the command line documented above. */
  args?: (library: string, client: string, spec: ClientSpec) => string[];
  /** Per-request timeout. Default 15 s. */
  timeoutMs?: number;
}

const ALL = ["read", "add", "organize", "canvas", "settings", "destroy"];

export function defaultArgs(library: string, client: string, spec: ClientSpec): string[] {
  const kind = spec.kind ?? "app";
  const scopes = spec.scopes ?? (kind === "app" ? ALL : ["read", "add", "organize"]);
  return [
    "rpc",
    "--stdio",
    "--library",
    library,
    "--client-name",
    spec.name ?? client,
    "--client-kind",
    kind,
    "--scopes",
    scopes.join(","),
  ];
}

class Connection {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<string, (r: ResponseEnvelope) => void>();
  private stderr = "";

  constructor(command: string, args: string[]) {
    this.child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr.on("data", (d: Buffer) => {
      this.stderr = (this.stderr + d.toString()).slice(-4000);
    });
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      if (!line.trim()) return;
      const message = JSON.parse(line) as { id?: string; status?: string; event?: string };
      if (message.status && typeof message.id === "string") {
        this.pending.get(message.id)?.(message as ResponseEnvelope);
        this.pending.delete(message.id);
      }
      // Events ("event" key) are not asserted by scenarios yet.
    });
  }

  send(request: { id: string }, timeoutMs: number): Promise<ResponseEnvelope> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        reject(new Error(`no reply to ${request.id} in ${timeoutMs} ms; stderr: ${this.stderr}`));
      }, timeoutMs);
      this.pending.set(request.id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      this.child.stdin.write(`${JSON.stringify(request)}\n`);
    });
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

export function stdioAdapter(options: StdioOptions): Adapter {
  const args = options.args ?? defaultArgs;
  return {
    name: "stdio",
    async open(clients) {
      const dir = mkdtempSync(join(tmpdir(), "squurl-conformance-"));
      const library = join(dir, "Conformance.squurllibrary");
      const connections = new Map<string, Connection>();
      // Start the app client first so it creates the library before the others open it.
      for (const [name, spec] of Object.entries(clients).sort(([a], [b]) =>
        a === "app" ? -1 : b === "app" ? 1 : 0,
      )) {
        const c = new Connection(options.command, args(library, name, spec));
        connections.set(name, c);
        if (name === "app") {
          await c.send({ v: 1, id: "ready", command: "library.info", params: {} } as never, 30_000);
        }
      }
      return {
        send(client, request) {
          const c = connections.get(client);
          if (!c) throw new Error(`no client ${client}`);
          return c.send(request, options.timeoutMs ?? 15_000);
        },
        async close() {
          await Promise.all([...connections.values()].map((c) => c.close()));
          rmSync(dir, { recursive: true, force: true });
        },
      };
    },
  };
}
