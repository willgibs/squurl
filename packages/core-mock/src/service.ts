// The app-level service, in memory: the client registry with its pairing states, the agent access
// switches and an Inbox of failed entries (docs/protocols/socket.md, inbox-spool.md). The real
// service lives in the app; `squurl rpc --stdio` has no service layer.
import { BrowserId, GRANTABLE_SCOPES } from "@squurl/api";
import type { ParamsOf, ResultOf } from "@squurl/api/commands";
import type {
  AgentAppSetup,
  ClientID,
  ClientKind,
  ClientRecord,
  ClientRecordState,
  ClientSetup,
  ExtensionBlocked,
  ExtensionBrowser,
  InboxFailedEntry,
  PairingOutcome,
  PairingRequest,
  Scope,
} from "@squurl/api/types";
import { MockFolders } from "./folders.ts";
import type { Context, MockClient, MockLibrary } from "./library.ts";
import { MockPlace } from "./place.ts";
import { MockError } from "./store.ts";

/** A save the extension made while Squurl did not answer, as its native host queues it. */
export interface QueuedSave {
  /** The browser it was made in, when the native host could tell. */
  browser?: ExtensionBrowser["id"];
  /** When it was made. Default: now. */
  at?: string;
  /** The params of its `items.add`. */
  params: unknown;
}

interface WaitingSave {
  id: string;
  at: string;
  save: QueuedSave;
}

interface RecordRow {
  id: ClientID;
  label: string;
  name: string;
  kind: ClientKind;
  scopes: Scope[];
  state: ClientRecordState;
  setup: ClientSetup;
  createdAt: number;
  lastSeenAt?: number;
  paused: boolean;
  /** The app that started its program when it last connected. */
  app?: AgentAppSetup;
  /**
   * Which words of the levels the person agreed to (`ConsentWords` in the Swift service): 2 names
   * boards, 1 did not. Stories and tests set 1 for an app allowed before.
   */
  consent: number;
}

/** The version of the words that named boards, and the one the interface shows now. */
const BOARDS_CONSENT = 2;

/** What a client the person allowed before boards is told of them. */
export const BOARDS_NOT_ALLOWED =
  "this client may not see or change boards until the person allows it in Squurl Settings › Agents";

export const isAboutBoards = (command: string) => command.startsWith("boards.");

/** The person chooses a level (Read, Add or Organize) for these kinds. */
const hasLevel = (kind: ClientKind) => kind === "agent" || kind === "cli";

/** The helper path the mock fills into setup text; the app fills in the bundled helper's. */
export const MOCK_HELPER_PATH = "/Applications/Squurl.app/Contents/Helpers/squurl";

/** What the mock's `app.info` answers until a story sets `service.appInfo`. */
export const MOCK_APP_INFO: Readonly<ResultOf<"app.info">> = { version: "0.0.0", build: "1" };

/** What the mock's `library.storage` answers until a story sets `service.storage`. */
export const MOCK_LIBRARY_STORAGE: Readonly<ResultOf<"library.storage">> = {
  displayPath: "~/Pictures/Squurl/Main.squurllibrary",
  bytes: 1_843_200_000,
};

/** A library folder's path as long as `library.storage` allows: 1,024 characters. */
export const MOCK_LONG_LIBRARY_PATH = `~/Pictures/${"Inspiration/".repeat(82)}Moodboards/Main.squurllibrary`;

/** The browsers the mock finds on this Mac until a story sets `service.browsers`. */
export const MOCK_BROWSERS: readonly ExtensionBrowser[] = [
  { id: "chrome", name: "Google Chrome", enabled: false },
];

/**
 * One browser in each state a row shows: on and seen, on and never seen, off and seen before, off
 * and never seen. Stories set `service.browsers` to it, and `service.browsersBlocked` for an app
 * that runs from a place that will vanish.
 */
export const MOCK_BROWSERS_EACH_STATE: readonly ExtensionBrowser[] = [
  {
    id: "chrome",
    name: "Google Chrome",
    enabled: true,
    extensionSeenAt: "2026-11-30T09:12:00.000Z",
    lastSaveAt: "2026-11-30T09:14:00.000Z",
  },
  {
    id: "edge",
    name: "Microsoft Edge",
    enabled: false,
    extensionSeenAt: "2026-11-02T16:40:00.000Z",
    lastSaveAt: "2026-11-02T16:41:00.000Z",
  },
  { id: "brave", name: "Brave", enabled: false },
  { id: "arc", name: "Arc", enabled: true },
];

/** The one client every browser shares, made when the first browser is turned on. */
const EXTENSION_CLIENT = {
  kind: "extension",
  label: "extension",
  name: "Browser extension",
  scopes: ["read", "add"],
} as const;

const SETUP_CLIENT = {
  claude_desktop: "claude-desktop",
  claude_code: "claude-code",
  cursor: "cursor",
  vscode: "vscode",
} as const;

/**
 * The setup text for an agent app (docs/protocols/mcp.md, "Setting up an agent app"), as the
 * Swift service's `SetupText` writes it, character for character. A settings file gets its whole
 * JSON spread over lines, two spaces a level, keys in the order the app's documentation shows and
 * a list of strings on one line; Claude Code gets one command, its JSON on one line in single
 * quotes. The helper's path is a JSON string, so a space, a quote or a backslash stays valid JSON,
 * and every `'` in the command is closed, escaped and reopened, so a shell reads one argument.
 */
export function setupText(setup: keyof typeof SETUP_CLIENT, helper: string): string {
  const args = ["mcp", "--client", SETUP_CLIENT[setup]];
  const list = (items: readonly string[]) => `[${items.map((s) => JSON.stringify(s)).join(", ")}]`;
  const command = `"command": ${JSON.stringify(helper)}`;
  switch (setup) {
    case "claude_desktop":
      return servers([command, `"args": ${list(args)}`]);
    case "claude_code": {
      const entry = JSON.stringify({ type: "stdio", command: helper, args });
      return `claude mcp add-json --scope user squurl '${entry.replaceAll("'", "'\\''")}'`;
    }
    case "cursor":
      return servers(['"type": "stdio"', command, `"args": ${list(args)}`]);
    case "vscode":
      return servers([
        '"type": "stdio"',
        command,
        `"args": ${list(args)}`,
        `"tools": ${list(["*"])}`,
      ]);
  }
}

/** `{"mcpServers": {"squurl": {…}}}` over lines, the entry's members given one per line. */
function servers(members: readonly string[]): string {
  return [
    "{",
    '  "mcpServers": {',
    '    "squurl": {',
    members.map((m) => `      ${m}`).join(",\n"),
    "    }",
    "  }",
    "}",
  ].join("\n");
}

const PAIRING_BUSY =
  "Squurl is already waiting for an answer to a request to connect. Try again once it has been answered.";

/** Characters the interface never draws (`UNSAFE` in `cleanUntrustedText`), white space aside. */
const UNSHOWN =
  /[\p{Cc}\p{Co}\p{Cs}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF\uFFF9-\uFFFC\u2800]/gu;

/**
 * A client name as `nameInUse` compares it (socket.md, "Pairing"), as the Swift service's
 * `Names.comparable`: first the name as the interface shows it (`cleanUntrustedText` without its
 * length cut: NFC, white space as spaces, controls and the other characters it never draws
 * removed, each run of combining marks cut to three, then every default-ignorable code point
 * removed), then NFKC, white space trimmed and collapsed to one space, each code point lower-cased
 * on its own, and NFKC again. Look-alike letters from other scripts stay apart.
 */
export function comparableName(name: string): string {
  const shown = name
    .normalize("NFC")
    .replace(/\p{White_Space}/gu, " ")
    .replace(UNSHOWN, "")
    .replace(/(\p{M}{3})\p{M}+/gu, "$1")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "");
  const parts = shown
    .normalize("NFKC")
    .split(/\p{White_Space}+/u)
    .map((part) => part.replace(/\p{Default_Ignorable_Code_Point}/gu, ""))
    .filter((part) => part !== "");
  const lowered = Array.from(parts.join(" "), (c) => c.toLowerCase()).join("");
  return lowered.normalize("NFKC");
}

/** What a revoked client is told, by its record's name. */
export function revokedMessage(name: string): string {
  return `Squurl access for ${name} was turned off.`;
}

/** Drops scopes the kind can never hold, keeping the order of `GRANTABLE_SCOPES`. */
export function grantable(kind: ClientKind, scopes: readonly Scope[]): Scope[] {
  const allowed: readonly Scope[] = GRANTABLE_SCOPES[kind];
  return allowed.filter((s) => scopes.includes(s));
}

/** A label from a free-form name: lowercase letters, digits and hyphens, starting with a letter. */
export function labelFrom(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 32);
  return slug || "client";
}

/** How fast an agent or the command line may call: a burst of 120, then 10 a second per client. */
export const RATE_LIMIT = { burst: 120, perSecond: 10 } as const;

export class MockService {
  readonly records = new Map<ClientID, RecordRow>();
  readonly pending: PairingRequest[] = [];
  readonly declined = new Set<string>();
  readonly inbox = new Map<string, InboxFailedEntry>();
  /** What the extension's native host queued and nothing has imported yet. */
  private readonly waiting: WaitingSave[] = [];
  /** The queued saves in the failed list, for `inbox.retry`. */
  private readonly failedSaves = new Map<string, WaitingSave>();
  private queued = 0;
  /** Sessions connected to the library, for presence and for pairing answers. */
  readonly sessions = new Set<MockClient>();
  agentAccess: boolean;
  agentsPaused = false;
  /** Test and development hook: the registry file cannot be read, so the service fails closed. */
  registryUnavailable = false;
  /**
   * What `app.info` answers. Stories set any field: no `build`, or each `transientPlace`
   * (`translocated`, `temporary`, `disk_image`) for an app that runs from a place that will vanish.
   */
  appInfo: ResultOf<"app.info"> = { ...MOCK_APP_INFO };
  /**
   * What `library.storage` answers. Stories set any field: `MOCK_LONG_LIBRARY_PATH`, or no `bytes`
   * for a library whose size has not been measured yet.
   */
  storage: ResultOf<"library.storage"> = { ...MOCK_LIBRARY_STORAGE };
  /**
   * The browsers on this Mac, in any order (answers follow `BrowserId`'s). Stories set
   * `MOCK_BROWSERS_EACH_STATE`, or their own records.
   */
  browsers: ExtensionBrowser[] = MOCK_BROWSERS.map((b) => ({ ...b }));
  /** Set for an app that runs from a place that will vanish: no browser can be turned on or off. */
  browsersBlocked: ExtensionBlocked | undefined = undefined;
  /** Folders Squurl watches and the iPhone's folder. Stories call `folders.set` with fixtures. */
  readonly folders: MockFolders;
  /** Where the library is. Stories take its disk away (`place.disconnect`) and bring it back. */
  readonly place: MockPlace;
  private requests = 0;
  /**
   * The rate limit's clock, in ms, apart from the library's (which moves 1 ms a call). Tests set
   * their own.
   */
  rateNow: () => number = () => Date.now();
  /** Each agent's or command line's bucket, by client record. */
  private readonly buckets = new Map<ClientID, { available: number; last: number }>();

  constructor(
    private readonly lib: MockLibrary,
    options: { agentAccess: boolean },
  ) {
    this.agentAccess = options.agentAccess;
    this.folders = new MockFolders(lib, this);
    this.place = new MockPlace(lib);
  }

  /** The active record with this label, if any. */
  active(label: string): RecordRow | undefined {
    for (const r of this.records.values()) if (r.label === label && r.state === "active") return r;
    return undefined;
  }

  create(
    spec: { kind: ClientKind; label: string; name: string; scopes: readonly Scope[] },
    setup: ClientSetup,
  ): RecordRow {
    if (this.active(spec.label)) {
      throw new MockError("CONFLICT", `a client labelled ${spec.label} is already set up`, {
        reason: "label_taken",
        label: spec.label,
      });
    }
    const row: RecordRow = {
      id: this.lib.makeId<ClientID>("cli"),
      label: spec.label,
      name: spec.name,
      kind: spec.kind,
      scopes: grantable(spec.kind, spec.scopes),
      state: "active",
      setup,
      createdAt: this.lib.now(),
      paused: false,
      consent: BOARDS_CONSENT,
    };
    this.records.set(row.id, row);
    // Agent access is never turned on as a side effect (not by a connection, a pairing or a
    // set-up): only the app's clients.setAccess turns it on.
    return row;
  }

  /**
   * The latest revoked record with this label, unless the app has set the label up again (an
   * active record holds it). While one is returned, a program with this label and no valid
   * token is refused as revoked, until clients.remove deletes the record (or a reset clears all).
   */
  revoked(label: string): RecordRow | undefined {
    if (this.active(label)) return undefined;
    let found: RecordRow | undefined;
    for (const r of this.records.values())
      if (r.label === label && r.state === "revoked") found = r;
    return found;
  }

  /** What started a client counts from each time it connects; nothing certain takes the last away. */
  startedBy(row: RecordRow, app: AgentAppSetup | undefined): void {
    if (app) row.app = app;
    else delete row.app;
  }

  /** Adds a pairing request for an unpaired session, as its `pair` control line would. */
  request(client: MockClient): void {
    if (client.kind !== "agent" && client.kind !== "cli") return;
    // Failing closed: with no readable registry nothing can be paired, so nothing is asked.
    if (this.registryUnavailable) return;
    if (client.kind === "agent" && !this.agentAccess) return;
    if (this.revoked(client.label)) return;
    if (this.declined.has(client.label)) return;
    // A label an active record holds is refused `label_taken` by the real service: no prompt.
    if (this.active(client.label)) return;
    // One request per label, as the real service: a second is refused and asks nothing.
    if (this.pending.some((r) => r.label === client.label)) {
      client.refusal = { reason: "pairing_busy", message: PAIRING_BUSY };
      return;
    }
    const requestId = `pair_${++this.requests}`;
    const nameInUse = this.nameInUse(client.name);
    const request: PairingRequest = {
      requestId,
      kind: client.kind,
      label: client.label,
      name: client.name,
      scopes: grantable(client.kind, client.scopes),
      executablePath: client.executablePath ?? `/usr/local/bin/${client.label}`,
      ...(nameInUse ? { nameInUse } : {}),
      ...(client.app ? { app: client.app } : {}),
      requestedAt: this.lib.iso(this.lib.now()),
    };
    this.pending.push(request);
    client.pairingRequest = requestId;
    client.state = "pending";
    this.lib.emit({
      event: "client.pairingRequested",
      at: request.requestedAt,
      request: { ...request, scopes: [...request.scopes] },
    });
  }

  /** The asking session went away before an answer: its request is cancelled. */
  cancel(client: MockClient): void {
    const requestId = client.pairingRequest;
    const at = this.pending.findIndex((r) => r.requestId === requestId);
    if (requestId === undefined || at < 0) return;
    if ([...this.sessions].some((s) => s.pairingRequest === requestId)) return;
    this.pending.splice(at, 1);
    this.resolved(requestId, "cancelled");
  }

  private resolved(requestId: string, outcome: PairingOutcome, clientId?: ClientID): void {
    this.lib.emit({
      event: "client.pairingResolved",
      at: this.lib.iso(this.lib.now()),
      requestId,
      outcome,
      ...(clientId ? { clientId } : {}),
    });
  }

  view(row: RecordRow): ClientRecord {
    const { createdAt, lastSeenAt, consent, ...rest } = row;
    return {
      ...rest,
      ...(hasLevel(row.kind) && consent >= BOARDS_CONSENT ? { boards: true } : {}),
      scopes: [...row.scopes],
      createdAt: this.lib.iso(createdAt),
      ...(lastSeenAt !== undefined ? { lastSeenAt: this.lib.iso(lastSeenAt) } : {}),
      sessions: this.sessionCount(row.id),
      ...(this.nameInUse(row.name, row.id) ? { nameShared: true } : {}),
    };
  }

  /**
   * Whether an active client already has a name that reads the same (`comparableName`);
   * `except` leaves one client out, for `nameShared`, which asks it of a listed client.
   */
  nameInUse(name: string, except?: ClientID): boolean {
    const wanted = comparableName(name);
    return [...this.records.values()].some(
      (r) => r.id !== except && r.state === "active" && comparableName(r.name) === wanted,
    );
  }

  /** Whether the person has agreed to boards for this client. Only a chosen level can lack them. */
  mayUseBoards(client: { id: ClientID; kind: ClientKind }): boolean {
    const row = this.records.get(client.id);
    return !hasLevel(client.kind) || !row || row.consent >= BOARDS_CONSENT;
  }

  sessionCount(id: ClientID): number {
    if (this.records.get(id)?.state !== "active") return 0;
    let n = 0;
    for (const s of this.sessions) if (s.state === "paired" && s.id === id) n++;
    return n;
  }

  presence(id: ClientID): void {
    const row = this.records.get(id);
    if (!row) return;
    const sessions = this.sessionCount(id);
    this.lib.emit({
      event: "client.presence",
      at: this.lib.iso(this.lib.now()),
      clientId: id,
      name: row.name,
      kind: row.kind,
      connected: sessions > 0,
      sessions,
    });
  }

  /**
   * The service's check before any command: null when the session may proceed, otherwise the
   * ACCESS_DENIED reason. Refreshes the session's name and scopes from its record, so changes
   * apply to the next request.
   */
  access(
    client: MockClient,
  ):
    | { reason: string; message: string; retryable?: boolean }
    | { retryAfterMs: number; message: string }
    | null {
    const denied = this.denial(client);
    if (denied) return denied;
    // The rate limit: refused before anything runs or is recorded.
    const retryAfterMs = this.take(client);
    if (retryAfterMs !== null) {
      return { retryAfterMs, message: `Too many requests; wait ${retryAfterMs} ms.` };
    }
    const row = this.records.get(client.id);
    if (row && client.kind !== "app") {
      client.name = row.name;
      client.scopes = [...row.scopes];
      row.lastSeenAt = this.lib.now();
    }
    return null;
  }

  /**
   * Takes one request from the client's bucket (`RATE_LIMIT`, agents and the command line only):
   * null when it may run, otherwise the whole milliseconds until one may.
   */
  private take(client: MockClient): number | null {
    if (client.kind !== "agent" && client.kind !== "cli") return null;
    const now = this.rateNow();
    const b = this.buckets.get(client.id) ?? { available: RATE_LIMIT.burst, last: now };
    b.available = Math.min(
      RATE_LIMIT.burst,
      b.available + (Math.max(now - b.last, 0) / 1000) * RATE_LIMIT.perSecond,
    );
    b.last = now;
    this.buckets.set(client.id, b);
    if (b.available < 1) return Math.ceil(((1 - b.available) / RATE_LIMIT.perSecond) * 1000);
    b.available -= 1;
    return null;
  }

  /** True while the session's client is paused, alone or with every agent. Changes nothing. */
  paused(client: MockClient): boolean {
    return this.denial(client)?.reason === "paused";
  }

  /** `access` without its refresh: the ACCESS_DENIED reason, or null. */
  private denial(
    client: MockClient,
  ): { reason: string; message: string; retryable?: boolean } | null {
    if (client.kind === "app") return null;
    if (this.registryUnavailable) {
      return {
        reason: "registry_unavailable",
        message: "Squurl cannot read its list of paired apps; open Settings to reset it.",
      };
    }
    if (client.refusal) return { ...client.refusal };
    if (client.state === "declined") {
      return { reason: "denied", message: `Squurl did not allow ${client.name}.` };
    }
    const row = client.state === "paired" ? this.records.get(client.id) : undefined;
    if (!row) {
      return { reason: "not_paired", message: `${client.name} is not set up in Squurl.` };
    }
    if (row.state === "revoked") {
      return { reason: "revoked", message: revokedMessage(row.name) };
    }
    if (row.kind === "agent" && !this.agentAccess) {
      return { reason: "agents_off", message: "Agent access is turned off in Squurl." };
    }
    if (row.paused || ((row.kind === "agent" || row.kind === "cli") && this.agentsPaused)) {
      return {
        reason: "paused",
        message: "The user has paused agent access in Squurl.",
        retryable: true,
      };
    }
    return null;
  }

  /** Test and development hook: puts an entry in the Inbox's failed list. */
  fail(entry: InboxFailedEntry): void {
    this.inbox.set(entry.id, entry);
  }

  /**
   * Test and development hook: the extension's native host puts saves in the Inbox. They are
   * imported a moment later, as the app finds them there, unless something asks for them first.
   */
  queue(saves: readonly QueuedSave[]): void {
    for (const save of saves) {
      const id = `mock-save-${String(++this.queued).padStart(4, "0")}`;
      this.waiting.push({ id, at: save.at ?? this.lib.iso(this.lib.now()), save });
    }
    this.scanSoon();
  }

  private scanSoon(): void {
    setTimeout(() => this.importWaiting(), 0);
  }

  /** Runs each waiting save as the active `extension` client; without one it fails. */
  private importWaiting(): void {
    for (const entry of this.waiting.splice(0)) {
      const row = this.active(EXTENSION_CLIENT.label);
      const failure =
        row?.kind === "extension"
          ? this.importSave(row, entry)
          : {
              reason: "not_paired",
              message: "Turn on the browser extension in Squurl Settings.",
              inputs: [],
            };
      if (failure) {
        const { id, at } = entry;
        const failedAt = this.lib.iso(this.lib.now());
        this.fail({ id, source: "extension", createdAt: at, failedAt, ...failure });
        this.failedSaves.set(id, entry);
        continue;
      }
      // Saves are not always found in the order they were made.
      const browser = this.browsers.find((b) => b.id === entry.save.browser);
      if (browser && !(Date.parse(browser.lastSaveAt ?? "") >= Date.parse(entry.at))) {
        browser.lastSaveAt = entry.at;
      }
    }
  }

  /**
   * One queued save as the Mac's importer runs it: dated when it was made, without a collection
   * that is gone meanwhile, in a session of its own that a pause does not hold. Null when all of it
   * is in the library.
   */
  private importSave(
    row: RecordRow,
    { id, at, save }: WaitingSave,
  ): Pick<InboxFailedEntry, "reason" | "message" | "inputs"> | null {
    const { force: _, collectionId, inputs, ...rest } = save.params as Record<string, unknown>;
    const gone = !this.lib.tables.collection.has(collectionId as never);
    const params = {
      ...rest,
      ...(collectionId === undefined || gone ? {} : { collectionId }),
      inputs: Array.isArray(inputs) ? inputs.map((i) => ({ capturedAt: at, ...i })) : inputs,
    };
    const reply = this.lib.dispatch(
      {
        id: row.id,
        name: row.name,
        kind: row.kind,
        scopes: [...row.scopes],
        label: row.label,
        state: "paired",
        allowedCommands: ["items.add"],
      },
      { v: 1, id: `inbox-${id}`, command: "items.add", params },
      true,
    );
    if (reply.status === "error") {
      return { reason: reply.error.code, message: reply.error.message, inputs: [] };
    }
    const { outcomes } = reply.result as ResultOf<"items.add">;
    const failed = outcomes.flatMap((o) =>
      o.status === "failed" ? [{ index: o.index, error: o.error }] : [],
    );
    if (failed.length === 0) return null;
    return {
      reason: "inputs_failed",
      message: `${failed.length} of ${outcomes.length} inputs failed`,
      inputs: failed,
    };
  }

  /**
   * Imports what waits, then revokes the `extension` client (its sessions close) and removes its
   * record.
   */
  private extensionOff(): void {
    this.importWaiting();
    for (const r of [...this.records.values()]) {
      if (r.label !== EXTENSION_CLIENT.label) continue;
      if (r.state === "active") {
        r.state = "revoked";
        this.presence(r.id);
      }
      this.records.delete(r.id);
    }
  }

  private makeExtensionClient(): void {
    if (!this.active(EXTENSION_CLIENT.label)) this.create(EXTENSION_CLIENT, "extension");
  }

  /** Refuses a registry change while the registry cannot be read. */
  private readable(): void {
    if (this.registryUnavailable) {
      throw new MockError("CONFLICT", "the client registry cannot be read; reset it first", {
        reason: "registry_unavailable",
      });
    }
  }

  private list(): ResultOf<"clients.list"> {
    return {
      clients: [...this.records.values()]
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((r) => this.view(r)),
      pending: this.pending.map((p) => ({ ...p, scopes: [...p.scopes] })),
      declined: [...this.declined].sort(),
      agentAccess: this.agentAccess,
      agentsPaused: this.agentsPaused,
    };
  }

  private mustGet(id: ClientID): RecordRow {
    this.readable();
    const row = this.records.get(id);
    if (!row) throw new MockError("NOT_FOUND", `client ${id} does not exist`, { id });
    return row;
  }

  // Handlers ----------------------------------------------------------------------

  readonly handlers = {
    "clients.list": (): ResultOf<"clients.list"> =>
      this.registryUnavailable
        ? {
            clients: [],
            pending: [],
            declined: [],
            agentAccess: false,
            agentsPaused: this.agentsPaused,
            registryUnavailable: true,
          }
        : this.list(),

    "clients.setPaused": (
      _: Context,
      p: ParamsOf<"clients.setPaused">,
    ): ResultOf<"clients.setPaused"> => {
      const row = this.mustGet(p.id);
      if (row.kind === "extension") {
        throw new MockError(
          "INVALID",
          "clients.setPaused cannot pause the browser extension",
          { reason: "kind_not_allowed" },
          [
            {
              path: "$.params.id",
              message: "the browser extension is turned on and off, never paused",
            },
          ],
        );
      }
      if (row.state === "revoked") {
        throw new MockError("CONFLICT", `${row.name} is revoked`, { reason: "revoked" });
      }
      row.paused = p.paused;
      return { client: this.view(row) };
    },

    "clients.remove": (_: Context, p: ParamsOf<"clients.remove">): ResultOf<"clients.remove"> => {
      const row = this.mustGet(p.id);
      if (row.state !== "revoked") {
        throw new MockError("CONFLICT", `${row.name} is active; revoke it first`, {
          reason: "not_revoked",
        });
      }
      this.records.delete(row.id);
      return {};
    },

    "clients.resetRegistry": (): ResultOf<"clients.resetRegistry"> => {
      const dropped = this.pending.splice(0);
      this.records.clear();
      this.declined.clear();
      this.agentAccess = false;
      this.agentsPaused = false;
      this.registryUnavailable = false;
      for (const s of this.sessions) {
        if (s.kind === "app") continue;
        s.state = "unpaired";
        delete s.pairingRequest;
      }
      for (const r of dropped) this.resolved(r.requestId, "cancelled");
      // Browsers that were on stay on, and their client is made again at once.
      if (this.browsers.some((b) => b.enabled)) this.makeExtensionClient();
      return {};
    },

    "clients.setupText": (
      _: Context,
      p: ParamsOf<"clients.setupText">,
    ): ResultOf<"clients.setupText"> => ({
      setup: p.setup,
      text: setupText(p.setup, MOCK_HELPER_PATH),
      helperPath: MOCK_HELPER_PATH,
    }),

    "clients.create": (_: Context, p: ParamsOf<"clients.create">): ResultOf<"clients.create"> => {
      this.readable();
      // The app is never a registered client: nothing may mint an app-level identity.
      if (p.kind === "app") {
        throw new MockError(
          "INVALID",
          "clients.create cannot create the app",
          { reason: "kind_not_allowed" },
          [{ path: "$.params.kind", message: "the app is never a registered client" }],
        );
      }
      return { client: this.view(this.create(p, p.setup)) };
    },

    "clients.update": (_: Context, p: ParamsOf<"clients.update">): ResultOf<"clients.update"> => {
      const row = this.mustGet(p.id);
      if (row.state === "revoked") {
        throw new MockError("CONFLICT", `${row.name} is revoked`, { reason: "revoked" });
      }
      if (p.name !== undefined) row.name = p.name;
      if (p.scopes !== undefined) {
        const scopes = grantable(row.kind, p.scopes);
        // Organize, or the level it already had (Allow Boards), is a yes to boards. Less than it had,
        // or Add where it had Read, says nothing about them.
        const same =
          scopes.length === row.scopes.length && scopes.every((s) => row.scopes.includes(s));
        if (scopes.includes("canvas") || same) row.consent = BOARDS_CONSENT;
        row.scopes = scopes;
      }
      return { client: this.view(row) };
    },

    "clients.revoke": (_: Context, p: ParamsOf<"clients.revoke">): ResultOf<"clients.revoke"> => {
      const row = this.mustGet(p.id);
      if (row.state !== "revoked") {
        // What the extension queued is imported while its client can still run it.
        if (row.label === EXTENSION_CLIENT.label) this.importWaiting();
        // It replaces an older revoked record with its label, so one removal frees the label.
        for (const r of [...this.records.values()]) {
          if (r.label === row.label && r.state === "revoked") this.records.delete(r.id);
        }
        row.state = "revoked";
        this.presence(row.id); // its sessions are closed
      }
      const revoked = { client: this.view(row) };
      if (row.label === EXTENSION_CLIENT.label) {
        // The path of turning off the last browser, whole: every switch off (unless the app runs
        // from a place that will vanish, where nothing can be written), the record removed.
        if (!this.browsersBlocked) for (const b of this.browsers) b.enabled = false;
        this.extensionOff();
      }
      return revoked;
    },

    "clients.answerPairing": (
      _: Context,
      p: ParamsOf<"clients.answerPairing">,
    ): ResultOf<"clients.answerPairing"> => {
      this.readable();
      const at = this.pending.findIndex((r) => r.requestId === p.requestId);
      const request = this.pending[at];
      if (!request) {
        throw new MockError("NOT_FOUND", `no pairing request ${p.requestId} is pending`, {
          id: p.requestId,
        });
      }
      const waiting = [...this.sessions].filter((s) => s.pairingRequest === p.requestId);
      if (!p.allow) {
        this.pending.splice(at, 1);
        this.declined.add(request.label);
        for (const s of waiting) s.state = "declined";
        this.resolved(request.requestId, "denied");
        return {};
      }
      const row = this.create(
        {
          kind: request.kind,
          label: request.label,
          name: p.name ?? request.name,
          scopes: p.scopes ?? request.scopes,
        },
        "prompt",
      );
      this.startedBy(row, request.app);
      this.pending.splice(at, 1);
      // `paired`, then `welcome` on the same connection.
      for (const s of waiting) {
        s.id = row.id;
        s.state = "paired";
        delete s.pairingRequest;
      }
      if (waiting.length) this.presence(row.id);
      this.resolved(request.requestId, "approved", row.id);
      return { client: this.view(row) };
    },

    "clients.setAccess": (
      _: Context,
      p: ParamsOf<"clients.setAccess">,
    ): ResultOf<"clients.setAccess"> => {
      this.readable();
      const turnedOff = this.agentAccess && p.agentAccess === false;
      if (p.agentAccess !== undefined) this.agentAccess = p.agentAccess;
      if (turnedOff) {
        // Agents may not ask while access is off, so their open requests are withdrawn: not the
        // person's answer to them, so `cancelled`, as the real service and a reset do.
        const withdrawn = this.pending.filter((r) => r.kind === "agent");
        this.pending.splice(
          0,
          this.pending.length,
          ...this.pending.filter((r) => r.kind !== "agent"),
        );
        const ids = new Set(withdrawn.map((r) => r.requestId));
        for (const s of this.sessions) {
          if (s.pairingRequest === undefined || !ids.has(s.pairingRequest)) continue;
          s.state = "unpaired";
          delete s.pairingRequest;
        }
        for (const r of withdrawn) this.resolved(r.requestId, "cancelled");
      }
      if (p.agentsPaused !== undefined) this.agentsPaused = p.agentsPaused;
      for (const label of p.clearDeclined ?? []) this.declined.delete(label);
      return { agentAccess: this.agentAccess, agentsPaused: this.agentsPaused };
    },

    "app.info": (): ResultOf<"app.info"> => ({ ...this.appInfo }),

    "library.storage": (): ResultOf<"library.storage"> => ({ ...this.storage }),

    "extension.browsers": (): ResultOf<"extension.browsers"> => ({
      browsers: [...this.browsers]
        .sort((a, b) => BrowserId.options.indexOf(a.id) - BrowserId.options.indexOf(b.id))
        .map((b) => ({ ...b })),
      ...(this.browsersBlocked ? { blocked: this.browsersBlocked } : {}),
    }),

    "extension.setBrowser": (
      _: Context,
      p: ParamsOf<"extension.setBrowser">,
    ): ResultOf<"extension.setBrowser"> => {
      this.readable();
      const browser = this.browsers.find((b) => b.id === p.id);
      if (!browser) {
        throw new MockError("NOT_FOUND", "That browser is not on this Mac.", { id: p.id });
      }
      if (this.browsersBlocked) {
        throw new MockError(
          "CONFLICT",
          "Squurl runs from a place that will vanish. Move it to Applications first.",
          { reason: "transient_place" },
        );
      }
      const wasOn = browser.enabled;
      if (p.enabled) this.makeExtensionClient();
      browser.enabled = p.enabled;
      // The last one turned off.
      if (wasOn && !this.browsers.some((b) => b.enabled)) this.extensionOff();
      return { browser: { ...browser } };
    },

    "inbox.failed": (): ResultOf<"inbox.failed"> => ({
      entries: [...this.inbox.values()]
        .sort((a, b) => b.failedAt.localeCompare(a.failedAt))
        .slice(0, 1000),
    }),

    "inbox.retry": (_: Context, p: ParamsOf<"inbox.retry">): ResultOf<"inbox.retry"> => {
      if (!this.inbox.delete(p.id)) {
        throw new MockError("NOT_FOUND", `no failed Inbox entry ${p.id}`, { id: p.id });
      }
      const save = this.failedSaves.get(p.id);
      if (save && this.failedSaves.delete(p.id)) {
        this.waiting.push(save);
        this.scanSoon();
      }
      return { status: "queued" };
    },

    "inbox.discard": (_: Context, p: ParamsOf<"inbox.discard">): ResultOf<"inbox.discard"> => {
      if (!this.inbox.delete(p.id)) {
        throw new MockError("NOT_FOUND", `no failed Inbox entry ${p.id}`, { id: p.id });
      }
      this.failedSaves.delete(p.id);
      return {};
    },
  };
}
