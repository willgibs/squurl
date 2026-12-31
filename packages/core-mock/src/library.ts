// The mock core: one in-memory library, any number of connected clients, the Core API's
// envelope, validation, scopes, events and latency. Command logic lives in handlers.ts.
import {
  API_VERSION,
  commandsByName,
  GRANTABLE_SCOPES,
  requestFor,
  requestTooDeep,
  requestTooLarge,
  requestUnreadable,
  requestValueTooLarge,
} from "@squurl/api";
import type { ResultOf } from "@squurl/api/commands";
import type {
  ActivityID,
  AgentAppSetup,
  BackupState,
  BatchID,
  ClientID,
  ClientKind,
  CollectionID,
  Event,
  ItemID,
  LibraryID,
  MediaVariant,
  PictureSubject,
  ResponseEnvelope,
  Scope,
} from "@squurl/api/types";
import type { CoreHandler } from "@squurl/core-client";
import { MockAnalysis } from "./analysis.ts";
import { BoardAllowance } from "./board-allowance.ts";
import { type BoardChange, boardChanges, boardEvent, deleteBoardRows } from "./board-rows.ts";
import { type GivenLibrary, seedGiven, seedLibrary } from "./fixtures.ts";
import { bringing, type Handlers, handlers, tellMedia } from "./handlers.ts";
import { rng, UlidFactory } from "./ids.ts";
import type { Look } from "./look.ts";
import { type MockFile, MockMoves } from "./moves.ts";
import { layoutSize } from "./noteText.ts";
import { MockPages } from "./pdf.ts";
import { type LatePictures, MockPictures } from "./pictures.ts";
import { sentence, touchedBy } from "./sentences.ts";
import {
  BOARDS_NOT_ALLOWED,
  grantable,
  isAboutBoards,
  labelFrom,
  MockService,
  type QueuedSave,
  revokedMessage,
} from "./service.ts";
import { MockSight, type Seer } from "./sight.ts";
import { type ActivityRow, type ItemRow, MockError, Tables, Tx } from "./store.ts";
import {
  DAY_MS,
  deleteItemRows,
  pruneActivity,
  sealDeletion,
  trashCutoff,
  trashedIds,
} from "./trash.ts";
import { MockView } from "./view.ts";

export interface MockOptions {
  /** Fixture seed. The same seed gives the same library, ids included. Default 1. */
  seed?: number;
  /** Seeded items. Default 200; 0 for an empty library (conformance scenarios use 0). */
  items?: number;
  /** Library name. */
  name?: string;
  /** Milliseconds before each reply, or a function of the command. Default 0. */
  latency?: number | ((command: string) => number);
  /** The mock clock's start, in ms since 1970. Each call advances it by 1 ms. Default 2026-11-13. */
  startTime?: number;
  /**
   * "live": the real clock, for a library a person uses (the sample library), so its days are
   * theirs; `startTime` is then not read. Default "fixed": the clock above, so a test repeats.
   */
  clock?: "fixed" | "live";
  /**
   * Agent access (Settings → Agents) when the library opens. Off by default, as the product
   * starts: agent sessions get ACCESS_DENIED `agents_off` and agents cannot ask to pair. Samples
   * and tests that use agents pass true (a library whose user already turned it on). Either way
   * nothing a client does turns it on; only the app's `clients.setAccess` changes it.
   */
  agentAccess?: boolean;
  /**
   * Picture analysis (palette and text). "auto" (default): a new picture is pending and is read
   * on a timer right after its add. "manual": it stays pending until `finishAnalysis()`.
   */
  analysis?: "auto" | "manual";
  /**
   * Pictures come some time after their save, as a real core's do. Absent: with it, or as
   * `MockLibrary.latePictures` says. False: with it whatever that says, for a story that acts out
   * its own late picture.
   */
  pictures?: LatePictures | false;
  /**
   * A library given whole (the sample library): its items with their ages, collections
   * (one level of nesting), tags, palettes and texts, in place of the seeded one; `items` is then
   * not read. Absent: the seeded library, exactly as without this option.
   */
  library?: GivenLibrary;
  /** The things in an item's picture (`items.subjects`). Absent: nothing stands out in any. */
  subjects?: (item: { id: ItemID; title?: string }) => PictureSubject[];
}

export interface MockClientSpec {
  name?: string;
  kind?: ClientKind;
  /**
   * Default: every scope for the app, read and add for the extension, add for a phone, and read,
   * add and organize for anything else. Scopes the kind cannot hold are dropped.
   */
  scopes?: Scope[];
  /** Names its credential file in the registry. Default: derived from the name. */
  label?: string;
  /**
   * paired (default): an active client in the registry, created on first connect. unpaired:
   * connected without a valid token. pending: unpaired, and has asked to pair (agent or cli).
   */
  state?: "paired" | "unpaired" | "pending";
  /** The executable a pending client's request shows. Default `/usr/local/bin/<label>`. */
  executablePath?: string;
  /** The app that started it, as macOS would say (`StartingApp` in the Swift service). */
  app?: AgentAppSetup;
  /**
   * Host-only session option: the only commands this session may call. Extension sessions get
   * `EXTENSION_COMMANDS` unless this says otherwise.
   */
  allowedCommands?: readonly string[];
}

/** One session. The service updates it as pairing, scopes and names change. */
export interface MockClient {
  id: ClientID;
  name: string;
  kind: ClientKind;
  scopes: Scope[];
  label: string;
  state: "paired" | "unpaired" | "pending" | "declined";
  /**
   * Refused at its handshake (a revoked app's label, or a second request for a label whose first
   * is pending): every request gets this reason.
   */
  refusal?: { reason: "revoked" | "pairing_busy"; message: string };
  pairingRequest?: string;
  executablePath?: string;
  app?: AgentAppSetup;
  allowedCommands?: readonly string[];
}

/** A connection to the mock library. Satisfies `CoreHandler`, so `inProcessTransport` takes it. */
export interface MockConnection extends CoreHandler {
  readonly client: MockClient;
  /** Closes the session (client.presence follows for a paired client). */
  close(): void;
  /** Calls the handler each time `MockLibrary.reconnect()` simulates the transport coming back. */
  onReconnect(handler: () => void): () => void;
}

/**
 * The reads the activity record keeps (README, "Reads"), each with how many items its result
 * returned. `sync.changes` counts the distinct items its changes name.
 */
const READS: Partial<Record<string, (result: never) => number>> = {
  "items.query": (r: ResultOf<"items.query">) => r.rows.length,
  "items.get": (r: ResultOf<"items.get">) => r.items.length,
  "items.media": (r: ResultOf<"items.media">) => r.media.length,
  "items.sheet": (r: ResultOf<"items.sheet">) => r.entries.length,
  "items.imageText": (r: ResultOf<"items.imageText">) => r.texts.length,
  "items.partColors": (r: ResultOf<"items.partColors">) =>
    r.parts.filter((p) => p.state === "ready").length,
  "items.subjects": (r: ResultOf<"items.subjects">) => (r.state === "ready" ? 1 : 0),
  "items.cutout": () => 1,
  "items.pages": () => 1,
  "items.pageText": (r: ResultOf<"items.pageText">) => r.texts.length,
  "items.matches": (r: ResultOf<"items.matches">) => r.matches.length,
  "items.similar": (r: ResultOf<"items.similar">) => r.rows.length,
  "items.runs": (r: ResultOf<"items.runs">) => r.runs.reduce((n, run) => n + run.rows.length, 0),
  "boards.get": (r: ResultOf<"boards.get">) => r.items.length,
  "boards.picture": () => 0,
  "view.get": (r: ResultOf<"view.get">) => r.itemIds.length,
  "sync.changes": (r: ResultOf<"sync.changes">) =>
    new Set(r.changes.filter((c) => c.entity === "item").map((c) => c.key)).size,
};
/** The kinds of client whose reads are recorded. */
const READ_KINDS: ReadonlySet<ClientKind> = new Set(["agent", "cli"]);
/** A read joins a read of the same command younger than this. */
const READ_MERGE_MS = 60_000;

/** Events only the app's sessions receive. */
const APP_ONLY_EVENTS: ReadonlySet<Event["event"]> = new Set([
  "client.pairingRequested",
  "client.pairingResolved",
  "inbox.arrived",
  "board.changed",
  "place.changed",
]);
const seerOf = (kind: ClientKind): Seer =>
  kind === "agent" || kind === "cli" ? "agent" : "person";

/** Events only the app's sessions and the command line's receive. */
const PERSON_EVENTS: ReadonlySet<Event["event"]> = new Set(["move.changed"]);

/** The commands the app-level service lets the extension's sessions call (native-host.md). */
export const EXTENSION_COMMANDS: readonly string[] = [
  "library.info",
  "collections.list",
  "tags.list",
  "items.add",
  "items.amendSave",
  "sync.upsert",
];

const DEFAULT_SCOPES: Record<ClientKind, readonly Scope[]> = {
  app: GRANTABLE_SCOPES.app,
  agent: ["read", "add", "organize"],
  cli: ["read", "add", "organize"],
  extension: GRANTABLE_SCOPES.extension,
  phone: GRANTABLE_SCOPES.phone,
};

/** What a handler sees for one request. */
export interface Context {
  readonly lib: MockLibrary;
  readonly client: MockClient;
  readonly command: string;
  readonly batchId: BatchID;
  /** The batch that the request itself names. */
  readonly asked?: BatchID | undefined;
  /**
   * Runs a mutation. Rolls back on throw; records nothing when no row changed. `summary` is the
   * activity's sentence, or makes it from the body's value.
   */
  write<T>(
    summary: string | ((value: T) => string),
    body: (tx: Tx) => T,
  ): { value: T; activityId: ActivityID | null };
}

/** A saved item as its save left it: what a person touched since is theirs. */
export interface SaveMark {
  /** Every collection it was in, with the revision of its place there. */
  places: ReadonlyMap<CollectionID, number>;
  /** The one of them that the save made. */
  made: CollectionID | undefined;
  batchId: BatchID;
  /** The batch in which the save wrote something for this item. */
  wroteIn: BatchID | undefined;
}

export class MockLibrary {
  readonly tables = new Tables();
  /** What each client saved lately, for `items.amendSave`. */
  readonly saves = new Map<ClientID, Map<ItemID, SaveMark>>();
  /** The stand-in for picture analysis; derived data, outside the tables and the feed. */
  readonly analysis: MockAnalysis;
  /**
   * What pictures look like that are about to be added, by their content (`contentKeyOf`), where
   * somebody has read that from their pixels: the mock itself reads none.
   */
  readonly looks = new Map<
    string,
    Pick<Look, "color" | "palette"> & { width: number; height: number }
  >();
  /** The pages of saved PDFs and their words. */
  readonly pages: MockPages;
  readonly pictures: MockPictures;
  /** What hidden collections take out of sight. */
  readonly sight = new MockSight(this);
  /** Folders being brought in. */
  readonly moves: MockMoves;
  /** The app-level service: client registry, pairing and the Inbox. */
  readonly service: MockService;
  /** How much each agent may still change on boards. */
  readonly boardAllowance = new BoardAllowance();
  /** Where the library package would be; only `items.media` paths use it. */
  readonly root: string;
  readonly subjects: MockOptions["subjects"];
  readonly id: LibraryID;
  readonly name: string;
  readonly createdAt: number;
  epoch: string;
  /** What is open and selected in the window. */
  readonly view = new MockView();
  locked = false;
  /**
   * How the daily copies are doing, as the app is told (`library.info`): one is made when the
   * library opens and one a day after that. A story or a test says how else they are doing.
   */
  backup: BackupState = {};
  /** When the last daily copy was due (mock clock). */
  private lastCopy = 0;
  /** The newest deletion marker removed from the feed: an older cursor has missed it. */
  feedFloor = 0;
  private clock: number;
  private readonly live: boolean;
  /** When the thirty-day rules last ran (mock clock). */
  private lastExpiry = 0;
  /**
   * The app's own client: one id per library, as in the Swift store, shared by every app session
   * and by what the core does itself (trash.expire). Its name is the newest app session's.
   */
  private app: Pick<MockClient, "id" | "name" | "kind"> | undefined;
  private readonly ids: UlidFactory;
  private latency: MockOptions["latency"];
  private readonly listeners = new Set<(event: Event) => void>();
  private readonly reconnectHandlers = new Set<() => void>();
  private readonly queries = new Map<string, { query: unknown; client: ClientID }>();
  private queryCount = 0;

  /**
   * `MockOptions.pictures` of every library that is not told otherwise, asked as something comes in: a
   * whole run of specs with late pictures.
   */
  static latePictures: (() => LatePictures | undefined) | undefined;

  constructor(options: MockOptions = {}) {
    const seed = options.seed ?? 1;
    this.live = options.clock === "live";
    this.clock = this.live ? Date.now() : (options.startTime ?? Date.UTC(2026, 10, 13, 9, 0, 0));
    this.ids = new UlidFactory(rng(seed * 7919 + 1));
    this.latency = options.latency ?? 0;
    this.name = options.name ?? "Mock Library";
    this.createdAt = this.clock - 2 * 365 * 86_400_000;
    this.id = this.ids.make("lib", this.createdAt) as LibraryID;
    this.epoch = this.ids.make("ep", this.createdAt).slice(3, 15).toLowerCase();
    this.subjects = options.subjects;
    this.root = `/mock/${this.id}.squurllibrary`;
    // Off, as the product starts: a story or test whose agent writes passes `agentAccess: true`,
    // or its writes are refused `agents_off` and it hangs waiting for the library to settle.
    this.service = new MockService(this, { agentAccess: options.agentAccess ?? false });
    const given = options.library
      ? seedGiven(this.tables, this.ids, options.library, this.clock)
      : undefined;
    if (!given)
      seedLibrary(this.tables, this.ids, { seed, items: options.items ?? 200, now: this.clock });
    const read = (itemIds: ItemID[]) =>
      this.emit({
        event: "analysis.ready",
        at: this.iso(this.now()),
        itemIds: itemIds.slice(0, 1000),
        truncated: itemIds.length > 1000,
      });
    const manual = options.analysis === "manual";
    this.pictures = new MockPictures(
      () => (options.pictures ?? MockLibrary.latePictures?.()) || undefined,
      (ids, made) => tellMedia(this, ids, made),
      () => manual || this.analysis.finish(),
    );
    this.analysis = new MockAnalysis(
      this.tables,
      manual,
      read,
      (id) => this.pictures.waits(id) !== null,
    );
    this.pages = new MockPages(manual, read);
    this.moves = new MockMoves(this, bringing(this));
    this.analysis.seed(given);
    this.copyIfDue();
    // Opening the library runs the thirty-day rules.
    this.expire();
  }

  /** Puts folders on the mock's disk, for `${given}` in a scenario; answers where they are. */
  give(files: readonly MockFile[]): string {
    return this.moves.give(files);
  }

  /** Puts saves of the extension in the Inbox, as its native host does (`MockService.queue`). */
  queue(saves: readonly QueuedSave[]): void {
    this.service.queue(saves);
  }

  /** Moves the mock clock forward (tests: thirty days pass without waiting). */
  advanceClock(ms: number): void {
    this.clock += ms;
  }

  /**
   * The thirty-day rules (README "Trash"): deletes forever what has been in the trash for
   * TRASH_DAYS_BEFORE_DELETION days, as the app (command trash.expire), and removes activity
   * older than ACTIVITY_KEEP_DAYS with the feed markers of removed deletions. Runs when the
   * library opens and, while it is open, before the first request of each new day.
   */
  expire(): void {
    const now = this.now();
    this.lastExpiry = now;
    const ids = trashedIds(this, trashCutoff(now));
    if (ids.length > 0) {
      const { activityId } = this.write(
        this.appClient(),
        "trash.expire",
        this.makeId<BatchID>("bat"),
        sentence.deleted("trash.expire", ids.length),
        (tx) => {
          for (const id of ids) deleteItemRows(this, tx, id);
        },
      );
      if (activityId) sealDeletion(this, activityId, ids.length);
    }
    const old = [...this.tables.board.values()].filter(
      (b) => b.trashedAt !== undefined && b.trashedAt <= trashCutoff(now),
    );
    if (old.length > 0) {
      const { activityId } = this.write(
        this.appClient(),
        "trash.expire",
        this.makeId<BatchID>("bat"),
        sentence.deletedBoards("trash.expire", old.length),
        (tx) => {
          for (const b of old) deleteBoardRows(this, tx, b.id);
        },
      );
      if (activityId) this.sealBoards(activityId, old.length);
    }
    this.feedFloor = Math.max(this.feedFloor, pruneActivity(this, now));
  }

  /** After boards were deleted forever: see `sealDeletion`. */
  sealBoards(activityId: ActivityID, deleted: number): void {
    sealDeletion(this, activityId, deleted, "boards");
  }

  /** The daily check: runs `expire` once a day of mock clock has passed since the last run. */
  private expireIfDue(): void {
    if (this.time() - this.lastExpiry >= DAY_MS) this.expire();
  }

  /** Makes the daily copy when one is due. One that fails goes on failing until a test says so. */
  private copyIfDue(): void {
    const now = this.time();
    if (now - this.lastCopy < DAY_MS) return;
    this.lastCopy = now;
    if (!this.backup.failing) this.backup = { lastAt: this.iso(now) };
  }

  /**
   * Finishes every pending picture analysis and reads the words of every PDF now (and emits
   * analysis.ready for each); returns the ids. Only what is made is read: late pictures are made first.
   */
  finishAnalysis(): ItemID[] {
    this.pictures.finish();
    return [...new Set([...this.analysis.finish(), ...this.pages.finish()])];
  }

  /** The size an item is told with: none before it is known. */
  sizeOf(row: ItemRow): { width: number; height: number } {
    return this.pictures.isUnsized(row.id) ? { width: 0, height: 0 } : layoutSize(row);
  }

  /** Sends media.ready for these items (the first 1000 named), as the real core's announcer does. */
  mediaReady(ids: readonly ItemID[], variants: MediaVariant[]): void {
    this.emit({
      event: "media.ready",
      at: this.iso(this.now()),
      itemIds: ids.slice(0, 1000),
      truncated: ids.length > 1000,
      variants,
    });
  }

  /**
   * Originals leave the library folder, as when someone removes them in Finder: `items.media`
   * finds the original missing (the previews stay), and media.ready names the items with no
   * variant, as the real core's watcher does. Not in the change feed. Links and notes have none.
   */
  removeOriginals(ids: readonly ItemID[]): void {
    this.markOriginals(ids, true);
  }

  /** The originals are back: media.ready names the items with `original`. */
  restoreOriginals(ids: readonly ItemID[]): void {
    this.markOriginals(ids, false);
  }

  private markOriginals(ids: readonly ItemID[], gone: boolean): void {
    const changed: ItemID[] = [];
    for (const id of ids) {
      const row = this.tables.item.get(id);
      if (!row || row.kind === "url" || row.kind === "post" || row.kind === "note") continue;
      if ((row.originalGone ?? false) === gone) continue;
      if (gone) row.originalGone = true;
      else delete row.originalGone;
      changed.push(id);
    }
    if (changed.length) this.mediaReady(changed, gone ? [] : ["original"]);
  }

  /** The time without a read: the real one when the clock is live, and never back. */
  private time(): number {
    return this.live ? Math.max(this.clock, Date.now()) : this.clock;
  }

  /** The mock clock: every read advances it by 1 ms, so timestamps are distinct and ordered. */
  now(): number {
    this.clock = Math.max(this.clock + 1, this.time());
    return this.clock;
  }

  makeId<T extends string>(prefix: string): T {
    return this.ids.make(prefix, this.now()) as T;
  }

  setLatency(latency: MockOptions["latency"]): void {
    this.latency = latency;
  }

  /** Everything goes: another library, new and empty, is open from now on. */
  empty(): void {
    const { tables } = this;
    for (const table of [
      tables.item,
      tables.collection,
      tables.collection_item,
      tables.tag,
      tables.item_tag,
      tables.item_detail,
      tables.external_ref,
      tables.board,
      tables.board_node,
    ])
      table.clear();
    tables.feed.length = 0;
    tables.activities.length = 0;
    this.restartFeed();
  }

  /** Starts a new change-feed epoch, as a snapshot restore would: old sync cursors expire. */
  restartFeed(): void {
    this.epoch = this.makeId<string>("ep").slice(3, 15).toLowerCase();
    this.queries.clear();
  }

  /** Remembers a query's filter and sort for who asked it, so its cursor can stay short. */
  rememberQuery(query: unknown, client: ClientID): string {
    const id = `q${++this.queryCount}`;
    this.queries.set(id, { query, client });
    if (this.queries.size > 200) this.queries.delete(this.queries.keys().next().value as string);
    return id;
  }

  recallQuery(id: string, client: ClientID): unknown {
    const known = this.queries.get(id);
    return known?.client === client ? known.query : undefined;
  }

  /** The app's own client (see `app`); `name` is a new app session's. */
  private appClient(name?: string): Pick<MockClient, "id" | "name" | "kind"> {
    this.app ??= { id: this.makeId<ClientID>("cli"), name: name ?? "Squurl", kind: "app" };
    if (name !== undefined) this.app.name = name;
    return this.app;
  }

  /** The home folder the app-level service sees: `${home}` in a scenario. */
  get home(): string {
    return this.service.folders.home;
  }

  /** The library's package as the app-level service sees it: `${library}` in a scenario. */
  get libraryPath(): string {
    return this.service.folders.libraryPath;
  }

  connect(spec: MockClientSpec = {}): MockConnection {
    const kind = spec.kind ?? "app";
    const name = spec.name ?? (kind === "app" ? "Squurl" : `Mock ${kind}`);
    const client: MockClient = {
      id: kind === "app" ? this.appClient(name).id : this.makeId<ClientID>("cli"),
      name,
      kind,
      scopes: grantable(kind, spec.scopes ?? DEFAULT_SCOPES[kind]),
      label: spec.label ?? labelFrom(name),
      ...(spec.executablePath ? { executablePath: spec.executablePath } : {}),
      ...(spec.app ? { app: spec.app } : {}),
      state: kind === "app" ? "paired" : (spec.state ?? "paired"),
      ...(spec.allowedCommands
        ? { allowedCommands: spec.allowedCommands }
        : kind === "extension"
          ? { allowedCommands: EXTENSION_COMMANDS }
          : {}),
    };
    if (kind !== "app") {
      if (client.state === "paired") {
        const row =
          this.service.active(client.label) ??
          this.service.create(
            { kind, label: client.label, name, scopes: client.scopes },
            kind === "extension" ? "extension" : "manual",
          );
        client.id = row.id;
        this.service.startedBy(row, spec.app);
      } else {
        // A revoked app's label, with no valid token, is refused as revoked and asks nothing.
        const revoked = this.service.revoked(client.label);
        if (revoked) {
          client.state = "unpaired";
          client.refusal = { reason: "revoked", message: revokedMessage(revoked.name) };
        } else if (client.state === "pending") {
          client.state = "unpaired";
          this.service.request(client);
        }
      }
    }
    this.service.sessions.add(client);
    if (kind !== "app" && client.state === "paired") this.service.presence(client.id);
    return {
      client,
      handle: (request) => this.handle(client, request),
      subscribe: (handler) => {
        const listener = (event: Event) => {
          // A paused agent or command line hears nothing; what it missed it reads with
          // sync.changes. The app, the extension and a phone are not pausable and hear on.
          const held = (kind === "agent" || kind === "cli") && this.service.paused(client);
          const told =
            !APP_ONLY_EVENTS.has(event.event) &&
            (kind === "cli" || !PERSON_EVENTS.has(event.event));
          const heard = kind === "app" || (told && !held);
          if (heard) this.tell(kind, event, handler);
        };
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      },
      close: () => {
        if (!this.service.sessions.delete(client)) return;
        this.view.closed(client);
        if (kind !== "app" && client.state === "paired") this.service.presence(client.id);
        if (client.state === "pending") this.service.cancel(client);
      },
      onReconnect: (handler) => {
        this.reconnectHandlers.add(handler);
        return () => this.reconnectHandlers.delete(handler);
      },
    };
  }

  /**
   * Development and test hook: acts as if every connection's transport dropped and came back,
   * so each `onReconnect` handler runs (events sent meanwhile are lost, as they may be).
   */
  reconnect(): void {
    const handlers = [...this.reconnectHandlers];
    queueMicrotask(() => {
      for (const h of handlers) h();
    });
  }

  emit(event: Event): void {
    const listeners = [...this.listeners];
    queueMicrotask(() => {
      for (const l of listeners) l(event);
    });
  }

  /** An agent and a command line hear nothing of what is out of sight. */
  private tell(kind: ClientKind, event: Event, handler: (event: Event) => void): void {
    if (seerOf(kind) === "person") {
      handler(event);
      return;
    }
    const named = "itemIds" in event && event.itemIds !== undefined && event.itemIds.length > 0;
    const hidden =
      event.event === "changes" &&
      this.tables.activities.some((a) => a.id === event.activityId && this.sight.hidesActivity(a));
    const bare = this.sight.bare(
      event.event === "changes"
        ? { ...event, cursor: { ...event.cursor, epoch: this.sight.epochOf("agent") } }
        : event,
    );
    if (hidden || (named && "itemIds" in bare && bare.itemIds?.length === 0)) return;
    handler(bare);
  }

  private async handle(client: MockClient, raw: unknown): Promise<ResponseEnvelope> {
    const latency =
      typeof this.latency === "function"
        ? this.latency(String((raw as { command?: unknown })?.command))
        : this.latency;
    if (latency && latency > 0) await new Promise((r) => setTimeout(r, latency));
    else await Promise.resolve();
    // On receipt, as a real core reads it off the wire: the size first, then the nesting, as the
    // Swift core does. A value nested too deep is measured without encoding it, since
    // serializing one nested thousands deep throws.
    const deep = requestTooDeep(raw);
    const refused =
      (deep ? requestValueTooLarge(raw) : requestTooLarge(JSON.stringify(raw) ?? "")) ??
      deep ??
      requestUnreadable(raw);
    if (refused) {
      const rawId = (raw as { id?: unknown } | null)?.id;
      const usable = typeof rawId === "string" && rawId.length > 0 && rawId.length <= 64;
      // An id that is itself no Unicode text cannot be echoed.
      const id = usable && !requestUnreadable(rawId) ? rawId : null;
      return { status: "error", id, error: refused };
    }
    return this.dispatch(client, raw);
  }

  /**
   * Synchronous core of a request: validate, check scope, run the handler. `inProcess`: a session
   * the app opened itself (the Inbox importer's), which the service does not check first.
   */
  dispatch(client: MockClient, raw: unknown, inProcess = false): ResponseEnvelope {
    const rawId = (raw as { id?: unknown } | null)?.id;
    const id = typeof rawId === "string" && rawId.length > 0 && rawId.length <= 64 ? rawId : null;
    const fail = (
      code: MockError["code"],
      message: string,
      extra: Partial<Extract<ResponseEnvelope, { status: "error" }>["error"]> = {},
    ): ResponseEnvelope => ({ status: "error", id, error: { code, message, ...extra } });

    // The app-level service refuses the client itself before any command runs.
    const denied = inProcess ? null : this.service.access(client);
    if (denied && "retryAfterMs" in denied) {
      return fail("RATE_LIMITED", denied.message, {
        retryable: true,
        details: { retryAfterMs: denied.retryAfterMs },
      });
    }
    if (denied) {
      const { reason, message, retryable } = denied;
      return fail("ACCESS_DENIED", message, {
        details: { reason },
        ...(retryable ? { retryable } : {}),
      });
    }
    const command = (raw as { command?: unknown } | null)?.command;
    const def = typeof command === "string" ? commandsByName.get(command) : undefined;
    // A command of the contract this core does not answer yet is as unknown as one that is not in it.
    if (!def || !Object.hasOwn(handlers, def.name)) {
      return fail("UNKNOWN_COMMAND", `unknown command ${String(command)}`);
    }
    if (client.allowedCommands && !client.allowedCommands.includes(def.name)) {
      return fail("SCOPE_DENIED", `this session may not call ${def.name}`, {
        details: { reason: "command_not_allowed" },
      });
    }
    if (isAboutBoards(def.name) && !this.service.mayUseBoards(client)) {
      return fail("SCOPE_DENIED", BOARDS_NOT_ALLOWED, {
        details: { reason: "boards_not_allowed" },
      });
    }
    const parsed = requestFor(def.params).safeParse(raw);
    if (!parsed.success || id === null) {
      return fail("INVALID", `${def.name}: invalid request`, {
        issues: (parsed.error?.issues ?? []).slice(0, 100).map((i) => ({
          path: `$${i.path.map((p) => (typeof p === "number" ? `[${p}]` : `.${String(p)}`)).join("")}`,
          message: i.message.slice(0, 500),
        })),
      });
    }
    if (!client.scopes.includes(def.scope)) {
      return fail("SCOPE_DENIED", `${def.name} needs the ${def.scope} scope`, {
        details: { scope: def.scope },
      });
    }
    // Where the library is and who may use it can be asked for also while none is open.
    const missing =
      def.layer === "core" || def.name === "library.storage" ? this.service.place.refusal() : null;
    if (missing) {
      const { message, reason } = missing;
      // One that is there and did not open is a failure, as the app's own.
      return reason
        ? fail("LIBRARY_LOCKED", message, { retryable: true, details: { reason } })
        : fail("INTERNAL", message);
    }
    if (this.locked) {
      return fail("LIBRARY_LOCKED", "The library is busy; try again shortly.", { retryable: true });
    }
    this.expireIfDue();
    this.copyIfDue();
    const batchId = parsed.data.batchId ?? this.makeId<BatchID>("bat");
    const ctx: Context = {
      lib: this,
      client,
      command: def.name,
      batchId,
      asked: parsed.data.batchId,
      write: (summary, body) => this.write(client, def.name, batchId, summary, body),
    };
    const recorded = this.tables.activities.length;
    this.sight.seer = seerOf(client.kind);
    const { params, back } =
      this.sight.seer === "agent"
        ? this.sight.veil(parsed.data.params)
        : { params: parsed.data.params, back: <T>(answer: T): T => answer };
    try {
      if (def.mutates && isAboutBoards(def.name)) this.boardAllowance.check(client, this.now());
      const handler = handlers[def.name as keyof Handlers] as (c: Context, p: unknown) => unknown;
      const result = handler(ctx, params);
      const count = READS[def.name];
      // A read by an agent or the command line is recorded before it is answered, or refused.
      const read =
        count && READ_KINDS.has(client.kind)
          ? this.recordRead(client, def.name, batchId, count(result as never))
          : undefined;
      if (READ_KINDS.has(client.kind)) {
        // An agent's request and a command-line tool's are announced alike, as the core does.
        // The read's activity, else the newest this request wrote (an undo writes its own).
        const last =
          read ??
          (this.tables.activities.length > recorded ? this.tables.activities.at(-1) : undefined);
        this.emit({
          event: "agent.activity",
          at: this.iso(this.now()),
          clientId: client.id,
          clientName: client.name,
          clientKind: client.kind,
          command: def.name,
          ...(last ? { activityId: last.id, batchId: last.batchId } : {}),
          ...(last?.touched ? { touched: last.touched } : {}),
        });
      }
      return { status: "ok", id, result: back(result) };
    } catch (error) {
      if (error instanceof MockError) {
        // The id of the request is the caller's own, whatever it looks like.
        const { message, details } = back({ message: error.message, details: error.details });
        return fail(error.code, message, {
          ...(error.code === "RATE_LIMITED" ? { retryable: true } : {}),
          ...(details ? { details } : {}),
          ...(error.issues ? { issues: error.issues } : {}),
        });
      }
      return fail("INTERNAL", `mock core bug: ${String(error)}`);
    } finally {
      // The app reads tables between requests (the Inbox importer, a story), and is a person's.
      this.sight.seer = "person";
    }
  }

  /** Runs a mutation as a client, in a batch: a request's, or what goes on after one. */
  write<T>(
    client: Pick<MockClient, "id" | "name" | "kind">,
    command: string,
    batchId: BatchID,
    summary: string | ((value: T) => string),
    body: (tx: Tx) => T,
  ): { value: T; activityId: ActivityID | null } {
    const tx = new Tx(this.tables, this.now());
    let value: T;
    try {
      value = this.sight.watch(tx.ops, () => body(tx));
    } catch (error) {
      tx.rollback();
      throw error;
    }
    if (tx.ops.length === 0) return { value, activityId: null };
    try {
      this.assertBatchOwner(client, batchId);
    } catch (error) {
      tx.rollback();
      throw error;
    }
    const activity: ActivityRow = {
      id: this.makeId<ActivityID>("act"),
      batchId,
      clientId: client.id,
      clientName: client.name,
      clientKind: client.kind,
      command,
      summary: typeof summary === "function" ? summary(value) : summary,
      touched: touchedBy(tx.ops),
      at: tx.now,
      ops: tx.ops,
    };
    this.boardAllowance.take(client, tx.ops);
    this.record(activity);
    return { value, activityId: activity.id };
  }

  /**
   * Records a read: it joins the client's newest read of the same command, whatever its batch and
   * whatever reads of other commands came after it, when that read is less than `READ_MERGE_MS`
   * old and the client has recorded no change since; else it is a new activity in the request's
   * batch (its own when the request names none). A batch of another client is refused.
   */
  private recordRead(
    client: MockClient,
    command: string,
    batchId: BatchID,
    items: number,
  ): ActivityRow {
    const now = this.now();
    this.assertBatchOwner(client, batchId);
    const activities = this.tables.activities;
    const lastChange = activities.findLastIndex((a) => a.clientId === client.id && !a.read);
    const at = activities.findLastIndex(
      (a) => a.clientId === client.id && a.read !== undefined && a.command === command,
    );
    const newest = at > lastChange ? activities[at] : undefined;
    if (newest?.read && now - newest.at < READ_MERGE_MS) {
      newest.read = { calls: newest.read.calls + 1, items: newest.read.items + items };
      newest.at = now;
      newest.summary = sentence.read(command, newest.read);
      return newest;
    }
    const read = { calls: 1, items };
    const activity: ActivityRow = {
      id: this.makeId<ActivityID>("act"),
      batchId,
      clientId: client.id,
      clientName: client.name,
      clientKind: client.kind,
      command,
      summary: sentence.read(command, read),
      read,
      at: now,
      ops: [],
    };
    this.tables.activities.push(activity);
    return activity;
  }

  /**
   * A batch belongs to the client that wrote in it first: joining another client's batch
   * would mix work into its undo (and block the owner's). Throws SCOPE_DENIED `not_own_batch`.
   */
  assertBatchOwner(client: Pick<MockClient, "id">, batchId: BatchID): void {
    if (this.tables.activities.some((a) => a.batchId === batchId && a.clientId !== client.id)) {
      throw new MockError("SCOPE_DENIED", `batch ${batchId} belongs to another client`, {
        reason: "not_own_batch",
      });
    }
  }

  /** Appends an activity and its feed rows, then tells listeners. */
  record(activity: ActivityRow, boards: BoardChange[] = boardChanges(this, activity.ops)): void {
    this.tables.activities.push(activity);
    const itemIds = new Set<ItemID>();
    const entities = new Set<string>();
    for (const op of activity.ops) {
      this.tables.feed.push({
        seq: op.seq,
        entity: op.entity,
        key: op.key,
        op: op.after ? "upsert" : "delete",
        clientId: activity.clientId,
        activityId: activity.id,
        at: activity.at,
      });
      // Told as what answers it: a client from before contract 1.1.0 knows no "setting".
      entities.add(op.entity === "setting" ? "collection" : op.entity);
      const itemKey = op.key.split("/").find((k) => k.startsWith("itm_"));
      if (itemKey && op.entity !== "external_ref") itemIds.add(itemKey as ItemID);
      if (op.entity === "external_ref") {
        const row = (op.after ?? op.before) as { itemId: ItemID };
        itemIds.add(row.itemId);
      }
    }
    const ids = [...itemIds];
    this.emit({
      event: "changes",
      at: this.iso(activity.at),
      cursor: { epoch: this.epoch, seq: this.tables.seq },
      entities: [...entities] as never,
      itemIds: ids.slice(0, 1000),
      truncated: ids.length > 1000,
      clientId: activity.clientId,
      activityId: activity.id,
    });
    const who = { clientId: activity.clientId, activityId: activity.id };
    for (const change of boards) this.emit(boardEvent(change, who, this.iso(activity.at)));
  }

  iso(ms: number): string {
    return new Date(ms).toISOString();
  }

  get apiVersion(): string {
    return API_VERSION;
  }
}
