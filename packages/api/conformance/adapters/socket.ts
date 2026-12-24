// Runs scenarios against the real core and the real app-level service, over the real socket.
//
// One process per scenario: `squurl rpc --stdio --library <dir> --fake-fetch --service <folder>`
// serves the library and starts the service the app itself runs (`ServiceComposition`: `clients.json`,
// `credentials/`, `Inbox/` and the socket `<folder>/run/core.sock`) in a temporary folder. The app is not a socket
// client (the interface uses the bridge), so the "app" client and any other app-kind client talk
// over stdio, where the host routes the service's commands (`clients.*`, `inbox.*`, `app.info`,
// `library.storage`) to the service as the bridge does. The host's home folder is the temporary
// folder that holds the library (`CFFIXED_USER_HOME`), so `${home}` names a folder the core sees.
// Every other client connects to the socket, as `docs/protocols/socket.md` describes:
//   paired: the app creates it with clients.create, and it says hello with the token the service
//           wrote to credentials/<label>.token;
//   unpaired: hello without a token, answered `unpaired`;
//   pending: unpaired, then `pair`, answered `pairing pending`.
// A connection that ends (`refused`, `bye`) is opened again for the client's next request, with
// whatever token the credential file holds by then; a refusal becomes the ACCESS_DENIED error a
// client library reports for it. A declined label is only told `unpaired` with canRequest false
// on a new connection, so a client that was refused `denied` keeps reporting `denied`.
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Event, ResponseEnvelope } from "../../generated/types.gen.ts";
import { API_VERSION } from "../../src/index.ts";
import { makeGivenFolders } from "../given-folders.ts";
import type { Adapter, ClientSpec, QueuedSave } from "../runner.ts";
import { Host, openPayload } from "./stdio.ts";

/** The iPhone's folder in iCloud Drive's Shortcuts folder, under the home (as core-mock has it). */
const PHONE_FOLDER = "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/Squurl";

export interface SocketOptions {
  /** The executable, such as native/.build/debug/squurl. */
  command: string;
  /** Per-request timeout. Default 15 s. */
  timeoutMs?: number;
}

/** The one extension origin the host accepts (a made-up id). */
export const EXTENSION_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/";
// Every refusal but `library_closed` is ACCESS_DENIED with its reason, as `squurl` reports it
// (cli.md, exit 4).
const DENIED = new Set([
  "revoked",
  "denied",
  "agents_off",
  "not_paired",
  "client_mismatch",
  "pairing_busy",
  "pairing_timeout",
  "label_taken",
]);

type Line = Record<string, unknown>;

/** One socket connection, read line by line. */
class Connection {
  private readonly socket: Socket;
  private readonly answers = new Map<string, (r: ResponseEnvelope) => void>();
  private readonly watchers: Array<() => void> = [];
  /** Handshake lines, in order (`unpaired`, `pairing`, `paired`, `welcome`, `refused`). */
  readonly handshake: Line[] = [];
  welcomed = false;
  /** Set once the connection has ended: the `refused` or `bye` reason, or "closed". */
  ended?: { reason: string; message: string };

  private readonly events: Event[];

  constructor(path: string, events: Event[]) {
    this.events = events;
    this.socket = connect(path);
    this.socket.on("error", () => this.end({ reason: "closed", message: "connection failed" }));
    this.socket.on("close", () => this.end({ reason: "closed", message: "connection closed" }));
    const lines = createInterface({ input: this.socket, crlfDelay: Number.POSITIVE_INFINITY });
    lines.on("line", (l) => this.receive(l));
    lines.on("error", () => this.end({ reason: "closed", message: "connection failed" }));
  }

  private receive(text: string): void {
    const line = JSON.parse(text) as Line;
    if (typeof line.status === "string") {
      const id = String(line.id);
      this.answers.get(id)?.(line as unknown as ResponseEnvelope);
      this.answers.delete(id);
    } else if (typeof line.event === "string") {
      this.events.push(line as unknown as Event);
    } else if (line.control === "refused" || line.control === "bye") {
      this.end({ reason: String(line.reason), message: String(line.message ?? line.reason) });
    } else if (!this.welcomed && typeof line.control === "string") {
      this.handshake.push(line);
      if (line.control === "welcome") this.welcomed = true;
    }
    // `state`, `scopes` and `batch` after welcome need nothing here.
    this.notify();
  }

  private end(ended: { reason: string; message: string }): void {
    this.ended ??= ended;
    this.socket.destroy();
    for (const answer of this.answers.values()) answer(refusalError(null, this.ended));
    this.answers.clear();
    this.notify();
  }

  private notify(): void {
    for (const watcher of this.watchers.splice(0)) watcher();
  }

  write(line: unknown): void {
    this.socket.write(`${JSON.stringify(line)}\n`);
  }

  /** Waits until `done` holds, or `ms` pass (then false). */
  async until(done: () => boolean, ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    while (!done()) {
      const left = deadline - Date.now();
      if (left <= 0) return false;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.watchers.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return true;
  }

  /** The first handshake line with this control, once it has arrived. */
  async control(name: string, ms: number): Promise<Line | undefined> {
    const find = () => this.handshake.find((l) => l.control === name);
    await this.until(() => find() !== undefined || this.ended !== undefined, ms);
    return find();
  }

  send(request: { id: string }, ms: number): Promise<ResponseEnvelope> {
    if (this.ended) return Promise.resolve(refusalError(request.id, this.ended));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.answers.delete(request.id);
        reject(new Error(`no reply to ${request.id} in ${ms} ms`));
      }, ms);
      this.answers.set(request.id, (r) => {
        clearTimeout(timer);
        resolve({ ...r, id: request.id } as ResponseEnvelope);
      });
      this.write(request);
    });
  }

  close(): void {
    this.socket.destroy();
  }
}

/** The error a client library reports for a connection that ended this way. */
function refusalError(id: string | null, ended: { reason: string; message: string }) {
  const error = DENIED.has(ended.reason)
    ? { code: "ACCESS_DENIED", message: ended.message, details: { reason: ended.reason } }
    : { code: "APP_NOT_RUNNING", message: ended.message, retryable: true };
  return { status: "error", id, error } as unknown as ResponseEnvelope;
}

/** A scenario client on the socket, reconnecting after its connection ends. */
class Client {
  readonly events: Event[] = [];
  private connection?: Connection;
  private lastReason?: string;

  private readonly socketPath: string;
  private readonly credentials: string;
  readonly label: string;
  readonly spec: ClientSpec;
  private readonly timeout: number;

  constructor(
    socketPath: string,
    credentials: string,
    label: string,
    spec: ClientSpec,
    timeout: number,
  ) {
    this.socketPath = socketPath;
    this.credentials = credentials;
    this.label = label;
    this.spec = spec;
    this.timeout = timeout;
  }

  private known?: string;

  /** The credential file's token; a client keeps the one it read after the file is gone. */
  private token(): string | undefined {
    try {
      this.known = readFileSync(join(this.credentials, `${this.label}.token`), "utf8").trim();
    } catch {
      // Revoked (the file is deleted) or never paired.
    }
    return this.known;
  }

  /** A new connection that has said hello; resolves at its first answer. */
  async connect(bare = false): Promise<Connection> {
    const kind = this.spec.kind ?? "agent";
    const connection = new Connection(this.socketPath, this.events);
    this.connection = connection;
    connection.write({
      control: "hello",
      protocol: 1,
      apiVersion: API_VERSION,
      client: {
        kind,
        label: this.label,
        name: this.spec.name ?? this.label,
        token: bare ? undefined : this.token(),
        origin: kind === "extension" ? EXTENSION_ORIGIN : undefined,
      },
      events: ["changes", "job.progress", "media.ready", "analysis.ready", "move.changed"],
    });
    await connection.until(
      () => connection.handshake.length > 0 || connection.ended !== undefined,
      this.timeout,
    );
    return connection;
  }

  /** Sends `pair` with the spec's kind, name and scopes and waits for `pairing pending`. */
  async pair(): Promise<void> {
    const connection = this.connection;
    if (!connection) throw new Error(`${this.label} is not connected`);
    this.writePair(connection);
    const pending = await connection.control("pairing", this.timeout);
    if (!pending) throw new Error(`${this.label}: no pairing pending (${describe(connection)})`);
  }

  /**
   * A `connect` step: connects and, for a pending client the handshake lets ask, sends `pair`.
   * Ok with `{ handshake }` (welcome, unpaired or pairing), or the error its refusal becomes.
   */
  async arrive(): Promise<ResponseEnvelope> {
    const ok = (handshake: string) =>
      ({ status: "ok", id: null, result: { handshake } }) as unknown as ResponseEnvelope;
    // An `unpaired` program has no token, even when the label's credential file exists.
    const connection = await this.connect(this.spec.state === "unpaired");
    if (connection.ended) return refusalError(null, connection.ended);
    const first = connection.handshake[0];
    if (first?.control === "welcome") return ok("welcome");
    if ((this.spec.state ?? "paired") !== "pending" || first?.canRequest !== true) {
      return ok("unpaired");
    }
    this.writePair(connection);
    const pending = await connection.control("pairing", this.timeout);
    if (pending) return ok("pairing");
    if (connection.ended) return refusalError(null, connection.ended);
    throw new Error(`${this.label}: no answer to pair (${describe(connection)})`);
  }

  private writePair(connection: Connection): void {
    connection.write({
      control: "pair",
      kind: this.spec.kind ?? "agent",
      label: this.label,
      name: this.spec.name ?? this.label,
      scopes: this.spec.scopes ?? ["read", "add", "organize"],
    });
  }

  async send(request: { id: string }): Promise<ResponseEnvelope> {
    // A `bye` the app sent while answering the previous step is already in the socket's buffer;
    // read it before writing, or the write can meet the app's close and reset the connection
    // before the line is read.
    await new Promise((resolve) => setTimeout(resolve, 5));
    let connection = this.connection;
    // Asked to pair: the person may just have answered, so give `welcome` a moment.
    if (connection && !connection.welcomed && connection.handshake.some(isPairing)) {
      await connection.until(() => connection?.welcomed || connection?.ended !== undefined, 1500);
    }
    if (!connection || connection.ended) {
      if (connection?.ended) this.lastReason = connection.ended.reason;
      connection = await this.connect();
      const unpaired = connection.handshake[0]?.control === "unpaired";
      if (unpaired && connection.handshake[0]?.canRequest === false) {
        connection.close();
        const reason = this.lastReason === "denied" ? "denied" : "not_paired";
        return refusalError(request.id, { reason, message: `${this.label} is not paired` });
      }
    }
    if (connection.ended) this.lastReason = connection.ended.reason;
    return connection.send(request, this.timeout);
  }

  close(): void {
    this.connection?.close();
  }
}

/**
 * One entry as the native host writes it (docs/protocols/inbox-spool.md): made whole in `tmp/`,
 * then renamed into `new/`, so the importer never meets half of one.
 */
function writeEntry(inbox: string, id: string, save: QueuedSave): void {
  const entry = {
    spool: 1,
    id,
    createdAt: save.at ?? new Date().toISOString(),
    source: { kind: "extension", ...(save.browser ? { browser: save.browser } : {}) },
    command: "items.add",
    params: save.params,
    files: {},
  };
  const making = join(inbox, "tmp", id);
  mkdirSync(making, { mode: 0o700 });
  writeFileSync(join(making, "entry.json"), JSON.stringify(entry), { mode: 0o600 });
  renameSync(making, join(inbox, "new", id));
}

function isPairing(line: Line): boolean {
  return line.control === "pairing" || line.control === "paired";
}

function describe(connection: Connection): string {
  return JSON.stringify({ handshake: connection.handshake, ended: connection.ended });
}

export function socketAdapter(options: SocketOptions): Adapter {
  const timeout = options.timeoutMs ?? 15_000;
  return {
    name: "socket",
    async open(clients) {
      const dir = mkdtempSync(join(tmpdir(), "squurl-socket-"));
      const folder = join(dir, "S");
      const clock = join(dir, "clock");
      let offset = 0;
      const host = new Host(
        options.command,
        [
          "rpc",
          "--stdio",
          "--library",
          join(dir, "Conformance.squurllibrary"),
          "--fake-fetch",
          "--service",
          folder,
          "--extension-origin",
          EXTENSION_ORIGIN,
          // The file holds milliseconds the core adds to the time (advanceDays).
          "--fake-clock",
          clock,
        ],
        { ...process.env, CFFIXED_USER_HOME: dir },
      );
      const onSocket = new Map<string, Client>();
      let serial = 0;
      let queued = 0;
      const app = (command: string, params: unknown) =>
        host.send("app", { v: 1, id: `setup-${++serial}`, command, params } as never, timeout);
      try {
        // The app opens first (it creates the library); the socket is listening by then.
        await host.open("app", openPayload("app", clients.app ?? {}), 30_000);
        // The browsers' data folders the host looks in are under its folder (`<folder>/browsers`):
        // Google Chrome's alone, as the mock finds it.
        mkdirSync(join(folder, "browsers", "Google", "Chrome"), { recursive: true });
        // The places watched folders are checked against (core-mock's MOCK_WATCH_PLACES): the
        // seventeen folders, a file that is not one, and iCloud Drive's Shortcuts folder with
        // the iPhone's folder in it. The home, `/` and the library are there already.
        for (let i = 1; i <= 17; i++) {
          mkdirSync(join(dir, "Watch", String(i).padStart(2, "0")), { recursive: true });
        }
        writeFileSync(join(dir, "Watch", "note.txt"), "not a folder\n");
        mkdirSync(join(dir, PHONE_FOLDER), { recursive: true });
        makeGivenFolders(join(dir, "Given"));
        // iCloud Drive itself, which the service also asks for before it calls iCloud Drive on.
        mkdirSync(join(dir, "Library/Mobile Documents/com~apple~CloudDocs"), { recursive: true });
        const on = await app("clients.setAccess", { agentAccess: true });
        if (on.status !== "ok") throw new Error(`agent access: ${JSON.stringify(on)}`);
        for (const [name, spec] of Object.entries(clients)) {
          if (name === "app") continue;
          if ((spec.kind ?? "app") === "app") {
            await host.open(name, openPayload(name, spec), timeout);
            continue;
          }
          const label = spec.label ?? name;
          const client = new Client(
            join(folder, "run", "core.sock"),
            join(folder, "credentials"),
            label,
            spec,
            timeout,
          );
          onSocket.set(name, client);
          if (spec.later) continue;
          const state = spec.state ?? "paired";
          if (state === "paired") {
            const created = await app("clients.create", {
              kind: spec.kind,
              label,
              name: spec.name ?? name,
              scopes: spec.scopes ?? ["read", "add", "organize"],
              setup: spec.kind === "extension" ? "extension" : "manual",
            });
            if (created.status !== "ok") throw new Error(`${name}: ${JSON.stringify(created)}`);
          }
          const connection = await client.connect();
          const first = connection.handshake[0]?.control;
          if (first !== (state === "paired" ? "welcome" : "unpaired")) {
            throw new Error(`${name} (${state}): ${describe(connection)}`);
          }
          if (state === "pending") await client.pair();
        }
      } catch (error) {
        for (const client of onSocket.values()) client.close();
        await host.close();
        rmSync(dir, { recursive: true, force: true });
        throw error;
      }
      return {
        home: dir,
        library: join(dir, "Conformance.squurllibrary"),
        given: join(dir, "Given"),
        send(client, request) {
          if (!(client in clients) && client !== "app") throw new Error(`no client ${client}`);
          const socket = onSocket.get(client);
          return socket ? socket.send(request) : host.send(client, request, timeout);
        },
        events(client) {
          return onSocket.get(client)?.events ?? host.events.get(client) ?? [];
        },
        async connect(client) {
          const socket = onSocket.get(client);
          if (!socket || !clients[client]?.later) throw new Error(`${client} cannot connect`);
          return socket.arrive();
        },
        async queue(saves) {
          for (const save of saves) {
            const id = `conformance-${String(++queued).padStart(4, "0")}`;
            writeEntry(join(folder, "Inbox"), id, save);
          }
        },
        async advanceClock(ms) {
          offset += ms;
          writeFileSync(clock, String(offset));
        },
        async disconnect(client) {
          const socket = onSocket.get(client);
          if (socket) socket.close();
          else if (client in clients) host.end(client);
          else throw new Error(`no client ${client}`);
        },
        async close() {
          for (const client of onSocket.values()) client.close();
          await host.close();
          rmSync(dir, { recursive: true, force: true });
        },
      };
    },
  };
}
