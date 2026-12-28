// What agents did (Settings → Agents, "Recent activity", and the Activity page), from
// `history.list`, grouped into sessions: one session is one batch.
//
// Whose activity: what agent apps and command-line tools did, told by the kind the activity
// carries (`clientKind` agent or cli), so a removed app's sessions stay under the name they carry.
// An activity written before contract 0.10.0 carries no kind: it is listed when `clients.list`
// names its client as agent or cli (active or revoked). The person's own changes and the core's own
// housekeeping (kind app, `trash.expire` among them) and the browser extension's saves are out.
// Folders that were brought in are in, also those the person brought in with the app: their undo has
// no other place once the line at the window's foot has gone.
// The person's undo of an agent's change is not a row of its own: it is the "undone by you" state
// of what it undid. Reads are in `history.list` (contract 0.14.0): a read is a row of its session
// (`read` set) that is never sent to undo; the core skips reads when it undoes a batch.
//
// The core records a move, and the undo of a large one, in parts of a hundred files (packages/api
// README, "Bringing in folders"). Here it is one change that is undone whole (`whole`), and its number
// is the sum of its parts: what is read never ends in the middle of one (`toTheFirst`).
//
// No polling: the history is read when the store starts, on every `changes` event (an agent's
// change, or an undo), when a pairing is answered, when the transport reconnects, when the host
// asks again, and after an agent's read. Reads coalesce: one runs at a time and one more follows
// if asked meanwhile. An older page takes its turn among them, never beside one: it is asked for
// from the last entry shown, so nothing can come between the two and be left out.
//
// An entry once shown stays when a new one arrives above it, so a list left open grows with what
// happens. What a change costs does not: its read goes down to the newest entry shown, and further
// only for an old entry that changed too. Those are known: an event names the entry it is about (a
// read that joined an older one), and an undo names the entry it undid. The whole list is read
// again when events may have been missed, when names may have changed, and when the host asks.
//
// A read that fails under a list leaves it as it was, which would pass for all there is: it is
// tried again by itself, ever more rarely (as the grid's rows are). With no list yet the page says
// so and has its own Try Again.
//
// A read changes nothing, so no `changes` event says it happened: `agent.activity` does, sent once
// the read's row is in the history (the contract names the row in it). Agents read in runs, so the
// history is read once for all the reads of half a second, and not while the host holds it (a
// pointer on Undo: a new row would push another button under it).
//
// Nothing is shown as undone before the core confirms it. An undo on its way is named in
// `undoing` (the page shows it as pending); once the core answers, the history is read again and
// that read is the state shown. A refusal leaves the old state and rethrows.

import type {
  Activity,
  ActivityID,
  ActivityRead,
  BatchID,
  ClientID,
  ClientRecord,
  UndoTarget,
} from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import { isAgentClient } from "./clients.ts";
import { retryWait } from "./retry.ts";
import { undo } from "./undo.ts";
import { type AgentClock, systemClock } from "./working.ts";

/** How many activities a page of the history reads. */
export const ACTIVITY_PAGE = 100;

/** The most activities one `history.list` answers. */
const HISTORY_MOST = 500;
/** Asked for beyond what is known, so that one call usually holds what is new as well. */
const NEW_ROOM = 20;

interface History {
  activities: Activity[];
  hasMore: boolean;
}

const older = (a: ActivityID, b: ActivityID | null | undefined): ActivityID => (b && b < a ? b : a);

/** How long after an agent's read the history is read, once for every read meanwhile. */
export const READS_SHOWN_MS = 500;

export interface ActivityOptions {
  clock?: AgentClock;
  /**
   * While this says so, an agent's reads are not shown: the list must keep still. Asked when a
   * read is due and again every `READS_SHOWN_MS`. Anything else that happens shows at once.
   */
  holdReads?: () => boolean;
}

/** Whose a session is: the person's own have only the folders they brought in. */
export type ActivityBy = "agent" | "cli" | "app";

/** One change an agent made. */
export interface ActivityChange {
  id: ActivityID;
  command: string;
  /** The core's own words, untrusted (built from names other programs chose). */
  summary?: string;
  at: string;
  /** Undone by the person ("you"), or by the app or a tool itself ("app"). */
  undone?: "you" | "app";
  /** Who undid it, when another client did (not the person): its name then (untrusted). */
  undoneByName?: string;
  /** When it was undone, with the stamp of who did (both absent before contract 0.16.0). */
  undoneAt?: string;
  /**
   * This change is an app's own undo (board R13-2 A): what it reversed, as recorded with the undo.
   * Both parts are absent on records written before contract 0.16.0.
   */
  undid?: { command?: string; summary?: string };
  /** A read (how many calls and items): it changed nothing and has no undo. */
  read?: ActivityRead;
  /**
   * How many items it changed, where they can be found by it: absent for one that changed none, and
   * where its record went with an item that was deleted forever.
   */
  items?: number;
  /**
   * Folders that were brought in, or an undo of that. `parts`: the activities it was recorded in,
   * newest first. It is undone by its batch, never by one of them. Its `id` is that of the first,
   * which stays while more come.
   */
  whole?: { batchId: BatchID; parts: readonly ActivityID[]; items: number };
  /**
   * Pictures an app described, fifty at a time, in one session, or its undo of that: the activities,
   * newest first. An undo of this change takes back each of them, and nothing else the session did.
   */
  run?: readonly ActivityID[];
  /** Some of its parts are undone, and some are not. */
  partlyUndone?: true;
}

/** One batch: what one app did in one session, newest first; `changes` holds its reads too. */
export interface ActivitySession {
  batchId: BatchID;
  clientId: ClientID;
  /** The app's name as the core recorded it (untrusted). */
  clientName: string;
  /** app: the person, who brought folders in with Squurl itself. */
  clientKind: ActivityBy;
  changes: readonly ActivityChange[];
  /** When it began: its oldest change. */
  startedAt: string;
  /**
   * When its app was paired, while another active app's name reads the same (`nameShared`): the
   * header adds the date so the two can be told apart (board R13-2 A).
   */
  pairedAt?: string;
}

/** An app that appears in the history, for the filter: a removed app has the name it carried. */
export interface ActivityApp {
  id: ClientID;
  name: string;
  kind: "agent" | "cli";
}

export interface ActivitySnapshot {
  /** error: the last read failed and nothing was read before it. */
  status: "loading" | "ready" | "error";
  error: unknown;
  /** Newest first, only the filtered app's when a filter is set. */
  sessions: readonly ActivitySession[];
  /** Apps with activity: the paired ones in the order they were paired, then removed ones. */
  apps: readonly ActivityApp[];
  filter: ClientID | null;
  /** Older activity the core has not sent yet. */
  hasMore: boolean;
  loadingMore: boolean;
  /** Undos on their way, as `activity:<id>` or `batch:<id>`. */
  undoing: ReadonlySet<string>;
}

export type ActivityUndoTarget = UndoTarget;

export const undoKey = (t: ActivityUndoTarget) => `${t.kind}:${t.id}`;

export class ActivityStore {
  private raw: Activity[] = [];
  private clients: ClientRecord[] = [];
  private status: ActivitySnapshot["status"] = "loading";
  private error: unknown = null;
  private hasMore = false;
  private loadingMore = false;
  private filter: ClientID | null = null;
  private readonly inFlight = new Map<string, Promise<UndoTarget | null>>();
  private snap: ActivitySnapshot;
  private readonly listeners = new Set<() => void>();
  private off: (() => void)[] = [];
  /** The reads on their way, one after another; `wanted`: the newest rows are to be read. */
  private running: Promise<void> | null = null;
  private wanted = false;
  /** That read takes every entry shown again, or else goes down to the oldest one heard of. */
  private whole = false;
  private heard: ActivityID | null = null;
  /** Batches with a move of which no older part is left to be read. */
  private readonly begun = new Set<BatchID>();
  private disposed = false;
  private readonly clock: AgentClock;
  private readonly holdReads: () => boolean;
  /** The timer of the reads not shown yet. */
  private readsDue: unknown = null;
  /** The timer of the next try after a read failed, and how many such tries failed in a row. */
  private retryDue: unknown = null;
  private retries = 0;

  constructor(
    readonly client: CoreClient,
    private readonly pageSize = ACTIVITY_PAGE,
    options: ActivityOptions = {},
  ) {
    this.clock = options.clock ?? systemClock;
    this.holdReads = options.holdReads ?? (() => false);
    this.snap = this.compute();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): ActivitySnapshot => this.snap;

  /** Subscribes to events (before the first read, so nothing is missed) and reads the history. */
  async start(): Promise<void> {
    this.off.push(
      this.client.subscribe((event) => {
        if (event.event === "changes") {
          this.heard = older(event.activityId, this.heard);
          void this.readNew();
        } else if (event.event === "client.pairingResolved") {
          void this.refresh();
        } else if (event.event === "agent.activity") {
          // An agent's or a command-line tool's request. A change says what it touched, and its
          // `changes` event is on its way: only a read.
          if (event.activityId && !event.touched) {
            this.heard = older(event.activityId, this.heard);
            this.readSoon();
          }
        }
      }),
    );
    const r = this.client.onReconnect?.(() => void this.refresh());
    if (r) this.off.push(r);
    await this.refresh();
  }

  /** Reads the history for the reads since the last time, once `READS_SHOWN_MS` have passed. */
  private readSoon(): void {
    if (this.readsDue !== null || this.disposed) return;
    this.readsDue = this.clock.setTimeout(() => {
      this.readsDue = null;
      if (this.holdReads()) this.readSoon();
      else void this.readNew();
    }, READS_SHOWN_MS);
  }

  private readsShown(): void {
    if (this.readsDue !== null) this.clock.clearTimeout(this.readsDue);
    this.readsDue = null;
  }

  /** Reads the history again, as far back as already read. */
  refresh(): Promise<void> {
    this.whole = true;
    return this.readNew();
  }

  /** Reads what is new, and what an event said changed. */
  private readNew(): Promise<void> {
    this.readsShown();
    this.wanted = true;
    return this.run();
  }

  /** Tries again later what a failed read owes. A read that something asks for does not wait. */
  private retryLater(): void {
    if (this.retryDue !== null) return;
    this.retryDue = this.clock.setTimeout(
      () => {
        this.retryDue = null;
        void this.readNew();
      },
      retryWait(this.retries++),
    );
  }

  private retryDone(): void {
    if (this.retryDue !== null) this.clock.clearTimeout(this.retryDue);
    this.retryDue = null;
    this.retries = 0;
  }

  /**
   * Reads the next older page. Not while a failed read waits for its next try: the page asks each
   * time it is drawn with its end in view, and that try draws it.
   */
  loadMore(): Promise<void> {
    if (this.raw.length === 0 || !this.hasMore || this.loadingMore) return Promise.resolve();
    if (this.retryDue !== null) return Promise.resolve();
    this.loadingMore = true;
    this.emit();
    return this.run();
  }

  /** The one place reads start, one at a time: a page the person waits for goes first. */
  private run(): Promise<void> {
    if (this.running) return this.running;
    if (this.disposed) return Promise.resolve();
    this.running = (async () => {
      try {
        while ((this.loadingMore || this.wanted) && !this.disposed) {
          if (this.loadingMore) await this.readOlder();
          else await this.read();
        }
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async read(): Promise<void> {
    const { whole, heard } = this;
    this.wanted = this.whole = false;
    this.heard = null;
    try {
      const [list, history] = await Promise.all([
        this.client.call("clients.list", {}),
        this.readBack(whole, heard).then((read) => this.toTheFirst(read)),
      ]);
      if (this.disposed) return;
      this.clients = list.clients;
      this.raw = history.activities;
      this.hasMore = history.hasMore;
      this.status = "ready";
      this.error = null;
      this.retryDone();
    } catch (error) {
      if (this.disposed) return;
      // The next read owes what this one did not bring.
      this.whole ||= whole;
      if (heard) this.heard = older(heard, this.heard);
      if (this.status === "ready") this.retryLater();
      else this.status = "error";
      this.error = error;
    }
    this.emit();
  }

  /**
   * The history from its newest entry down to the last one shown (a page when that is more). It is
   * read down to the newest one shown, to `heard` and to what a new undo names, or with `whole` to
   * the end; what lies below has not changed and is kept. Ids are ULIDs and the core lists by them,
   * so an older entry has a smaller one: an end is found even when its entry is no longer kept.
   */
  private async readBack(whole: boolean, heard: ActivityID | null): Promise<History> {
    const last = this.raw.at(-1)?.id;
    const newest = this.raw[0]?.id;
    const undoneBy = new Map(this.raw.map((a) => [a.id, a.undoneBy]));
    let to = whole || !newest ? last : older(newest, heard);
    const activities: Activity[] = [];
    for (;;) {
      const before = activities.at(-1)?.id;
      const down = to;
      const left = down ? this.raw.filter((a) => a.id >= down).length - activities.length : 0;
      const page = await this.client.call("history.list", {
        limit: left > 0 ? Math.min(HISTORY_MOST, left + NEW_ROOM) : this.pageSize,
        ...(before ? { before } : {}),
      });
      for (const a of page.activities) {
        activities.push(a);
        // A new undo, or one undone itself since, changed the entry it names.
        const news = !undoneBy.has(a.id) || undoneBy.get(a.id) !== a.undoneBy;
        if (news && a.undoes && to) to = older(to, a.undoes);
      }
      const end = activities.at(-1);
      if (page.hasMore && end && last && end.id > last) {
        if (page.activities.length > 0 && to && end.id > to) continue;
        const kept = this.raw.filter((a) => a.id < end.id);
        return { activities: [...activities, ...kept], hasMore: this.hasMore };
      }
      // What came beyond the last one shown is left for the next page.
      const beyond = last ? activities.findIndex((a) => a.id < last) : -1;
      const keep = beyond < 0 ? activities.length : Math.max(beyond, this.pageSize);
      const hasMore = page.hasMore || keep < activities.length;
      return { activities: activities.slice(0, keep), hasMore };
    }
  }

  /**
   * Reads on while a move, or a run of described pictures, goes on below the last entry: its number
   * is that of all its parts.
   */
  private async toTheFirst(read: History): Promise<History> {
    let { activities, hasMore } = read;
    const byId = new Map(activities.map((a) => [a.id, a]));
    const parts = activities.filter(
      (a) => ofMove(a, byId) !== undefined || typeof ofRun(a, byId) === "number",
    );
    for (const batchId of new Set(parts.map((a) => a.batchId))) {
      if (this.begun.has(batchId)) continue;
      let first: ActivityID | undefined;
      for (let more = hasMore; more; ) {
        const before = first ?? (activities.at(-1)?.id as ActivityID);
        const page = await this.client.call("history.list", {
          batchId,
          before,
          limit: HISTORY_MOST,
          changes: true,
        });
        first = page.activities.at(-1)?.id ?? first;
        more = page.hasMore;
      }
      while (hasMore && first && (activities.at(-1)?.id as ActivityID) > first) {
        const page = await this.client.call("history.list", {
          before: activities.at(-1)?.id as ActivityID,
          limit: HISTORY_MOST,
        });
        activities = [...activities, ...page.activities];
        hasMore = page.hasMore && page.activities.length > 0;
      }
      this.begun.add(batchId);
    }
    return { activities, hasMore };
  }

  private async readOlder(): Promise<void> {
    try {
      const page = await this.client.call("history.list", {
        before: this.raw.at(-1)?.id as ActivityID,
        limit: this.pageSize,
      });
      const { activities, hasMore } = await this.toTheFirst({
        activities: [...this.raw, ...page.activities],
        hasMore: page.hasMore,
      });
      this.raw = activities;
      this.hasMore = hasMore;
    } catch {
      if (!this.disposed) this.retryLater();
    } finally {
      this.loadingMore = false;
      this.emit();
    }
  }

  /** Shows one app's sessions (null: every app's). */
  setFilter(id: ClientID | null): void {
    if (this.filter === id) return;
    this.filter = id;
    this.emit();
  }

  /**
   * Undoes one change or every change of a session not yet undone. Pending until the core answers
   * and the history is read again; a second call for the same target returns the first. Resolves
   * with what takes the undo back (the shell's Cmd+Z), or null when nothing changed. `batchId`: the
   * one that several undos of a single press share.
   */
  undo(target: ActivityUndoTarget, batchId?: BatchID): Promise<UndoTarget | null> {
    const key = undoKey(target);
    const running = this.inFlight.get(key);
    if (running) return running;
    const done = (async () => {
      try {
        const run = this.runIn(target);
        const back = run
          ? await undoEach(this.client, run, batchId)
          : await undo(this.client, target, batchId);
        await this.refresh();
        return back;
      } finally {
        this.inFlight.delete(key);
        this.emit();
      }
    })();
    this.inFlight.set(key, done);
    this.emit();
    return done;
  }

  /**
   * The activities behind a change that stands for several, that are not undone yet. One that nobody
   * can undo any more, since a picture it names was deleted forever, keeps none of the others; null
   * when it is all that is left, and the core says why.
   */
  private runIn(target: ActivityUndoTarget): ActivityID[] | null {
    if (target.kind !== "activity") return null;
    for (const s of this.snap.sessions) {
      const run = s.changes.find((c) => c.id === target.id)?.run;
      if (!run) continue;
      const done = new Set(this.raw.filter((a) => a.undoneBy || a.cannotUndo).map((a) => a.id));
      const left = run.filter((id) => !done.has(id));
      return left.length > 0 ? left : null;
    }
    return null;
  }

  private compute(): ActivitySnapshot {
    const listed = this.clients.filter(isAgentClient);
    const records = new Map(listed.map((c) => [c.id, c]));
    const kind = activityKind(this.clients);
    const byId = new Map(this.raw.map((a) => [a.id, a]));
    const sessions = new Map<BatchID, ActivitySession & { changes: ActivityChange[] }>();
    /** The parts of each move, and of each undo of one, and where their one change stands. */
    const wholes = new Map<string, { in: ActivityChange[]; at: number; parts: Activity[] }>();
    /** The same of the pictures an app described in a session, and of the sheets it looked at. */
    const runs = new Map<string, { in: ActivityChange[]; at: number; parts: Activity[] }>();
    for (const a of this.raw) {
      const of = ofMove(a, byId);
      const clientKind = kind(a) ?? (of === 0 && a.clientKind === "app" ? "app" : undefined);
      if (!clientKind) continue;
      let s = sessions.get(a.batchId);
      if (!s) {
        s = {
          batchId: a.batchId,
          clientId: a.clientId,
          clientName: a.clientName ?? records.get(a.clientId)?.name ?? "",
          clientKind,
          changes: [],
          startedAt: a.at,
        };
        const paired = records.get(a.clientId);
        if (paired?.nameShared) s.pairedAt = paired.createdAt;
        sessions.set(a.batchId, s);
      }
      s.startedAt = a.at;
      if (of !== undefined) {
        const key = `${a.batchId} ${of}`;
        const whole = wholes.get(key);
        if (whole) {
          whole.parts.push(a);
          continue;
        }
        wholes.set(key, { in: s.changes, at: s.changes.length, parts: [a] });
      }
      const alike = ofRun(a, byId);
      if (alike !== undefined) {
        const key = `${a.batchId} ${alike}`;
        const run = runs.get(key);
        if (run) {
          run.parts.push(a);
          continue;
        }
        runs.set(key, { in: s.changes, at: s.changes.length, parts: [a] });
      }
      s.changes.push({
        id: a.id,
        command: a.command,
        ...(a.summary ? { summary: a.summary } : {}),
        at: a.at,
        ...(a.undoneBy ? undoneOf(a, byId, kind) : {}),
        ...(a.command === "history.undo"
          ? {
              undid: {
                ...(a.undoesCommand ? { command: a.undoesCommand } : {}),
                ...(a.undoesSummary ? { summary: a.undoesSummary } : {}),
              },
            }
          : {}),
        ...(a.read ? { read: a.read } : {}),
        ...itemsOf([a]),
      });
    }
    for (const { in: changes, at, parts } of wholes.values())
      changes[at] = wholeOf(parts, byId, kind);
    for (const { in: changes, at, parts } of runs.values()) {
      if (parts.length > 1) changes[at] = runOf(parts, byId, kind);
    }
    const all = [...sessions.values()];
    const seen = new Set(all.map((s) => s.clientId));
    const paired = listed.filter((c) => seen.has(c.id));
    const pairedIds = new Set(paired.map((c) => c.id));
    const removed = new Map<ClientID, ActivityApp>();
    for (const s of all) {
      if (s.clientKind === "app" || pairedIds.has(s.clientId) || removed.has(s.clientId)) continue;
      removed.set(s.clientId, { id: s.clientId, name: s.clientName, kind: s.clientKind });
    }
    return {
      status: this.status,
      error: this.error,
      sessions: this.filter ? all.filter((s) => s.clientId === this.filter) : all,
      apps: [
        ...paired.map((c) => ({ id: c.id, name: c.name, kind: c.kind as "agent" | "cli" })),
        ...removed.values(),
      ],
      filter: this.filter,
      hasMore: this.hasMore,
      loadingMore: this.loadingMore,
      undoing: new Set(this.inFlight.keys()),
    };
  }

  private emit(): void {
    if (this.disposed) return;
    this.snap = this.compute();
    for (const l of this.listeners) l();
  }

  dispose(): void {
    this.disposed = true;
    this.readsShown();
    this.retryDone();
    for (const f of this.off) f();
    this.off = [];
    this.listeners.clear();
  }
}

const MOVE = "moves.start";

/** What a part belongs to: 0 a move, 1 an undo of one, 2 the undo of that; undefined for all else. */
function ofMove(a: Activity, byId: ReadonlyMap<ActivityID, Activity>): number | undefined {
  if (a.command === MOVE) return 0;
  if (a.command !== "history.undo") return undefined;
  if (a.undoesCommand === MOVE) return 1;
  const undone = a.undoes ? byId.get(a.undoes) : undefined;
  const below = undone ? ofMove(undone, byId) : undefined;
  return below === undefined ? undefined : below + 1;
}

const DESCRIBED = "descriptions.write";
const SHEET = "items.sheet";

/**
 * What is one line in a session however often it was done: 0 pictures described, 1 an undo of that,
 * 2 the undo of that; "sheet" the sheets looked at for it; undefined for all else.
 */
function ofRun(
  a: Activity,
  byId: ReadonlyMap<ActivityID, Activity>,
): number | typeof SHEET | undefined {
  if (a.command === DESCRIBED) return 0;
  if (a.command === SHEET) return SHEET;
  if (a.command !== "history.undo") return undefined;
  if (a.undoesCommand === DESCRIBED) return 1;
  const undone = a.undoes ? byId.get(a.undoes) : undefined;
  const below = undone ? ofRun(undone, byId) : undefined;
  return typeof below === "number" ? below + 1 : undefined;
}

const counted = (n: number, one: string): string =>
  `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/**
 * What these did together, by the core's sentence of each (packages/api README, "Activity"): how many
 * pictures they described, and of how many they took the description away.
 */
function describedBy(parts: readonly Activity[]): string {
  let described = 0;
  let removed = 0;
  for (const { summary = "", touched } of parts) {
    const away = Number(/removed the description of (\d+)/i.exec(summary)?.[1] ?? 0);
    removed += away;
    described += Number(
      /Described (\d+)/.exec(summary)?.[1] ?? (away > 0 ? 0 : (touched?.items ?? 0)),
    );
  }
  if (described === 0 && removed > 0)
    return `Removed the description of ${counted(removed, "picture")}`;
  const said = `Described ${counted(described, "picture")}`;
  return removed === 0
    ? said
    : `${said}, and removed the description of ${removed.toLocaleString("en-US")}`;
}

/** What `parts` are together, newest first: more than one of a run. */
function runOf(
  parts: readonly Activity[],
  byId: ReadonlyMap<ActivityID, Activity>,
  kind: (a: Activity) => "agent" | "cli" | undefined,
): ActivityChange {
  const newest = parts[0] as Activity;
  // Of the first, which stays while more come.
  const { id, command, at } = parts.at(-1) as Activity;
  if (newest.read) {
    const add = (of: "calls" | "items") => parts.reduce((n, a) => n + (a.read?.[of] ?? 0), 0);
    const read = { calls: add("calls"), items: add("items") };
    const summary = `Looked at ${counted(read.items, "item")} on ${counted(read.calls, "contact sheet")}`;
    return { id, command, at, read, summary };
  }
  const times = Number(ofRun(newest, byId));
  const said = describedBy(parts);
  const undone = parts.filter((a) => a.undoneBy);
  const left = parts.some((a) => !a.undoneBy && !a.cannotUndo);
  return {
    id,
    command,
    at,
    summary: `${"Undid: ".repeat(times)}${said}`,
    ...(undone[0] && !left ? undoneOf(undone[0], byId, kind) : {}),
    ...(undone[0] && left ? { partlyUndone: true } : {}),
    ...(times > 0
      ? {
          undid: {
            ...(newest.undoesCommand ? { command: newest.undoesCommand } : {}),
            summary: `${"Undid: ".repeat(times - 1)}${said}`,
          },
        }
      : {}),
    run: parts.map((a) => a.id),
    ...itemsOf(parts),
  };
}

/** How many items these changed that they still find (`ActivityChange.items`). */
function itemsOf(parts: readonly Activity[]): Pick<ActivityChange, "items"> {
  const items = parts.reduce(
    (n, a) => n + (a.cannotUndo === "deleted_forever" ? 0 : (a.touched?.items ?? 0)),
    0,
  );
  return items > 0 ? { items } : {};
}

/** The one change that all of `parts` are, newest first. */
function wholeOf(
  parts: readonly Activity[],
  byId: ReadonlyMap<ActivityID, Activity>,
  kind: (a: Activity) => "agent" | "cli" | undefined,
): ActivityChange {
  const first = parts.at(-1) as Activity;
  // What an undo took back is counted as it came in: some of it can have stayed.
  const brought = (a: Activity): number => {
    const undone = a.undoes ? byId.get(a.undoes) : undefined;
    return undone ? brought(undone) : (a.touched?.items ?? 0);
  };
  const items = parts.reduce((n, a) => n + brought(a), 0);
  const said = `Brought in ${items.toLocaleString("en-US")} ${items === 1 ? "item" : "items"}`;
  const times = ofMove(first, byId) ?? 0;
  const undone = parts.filter((a) => a.undoneBy);
  const last = undone.reduce<Activity | undefined>(
    (a, b) => (a && (a.undoneAt ?? "") >= (b.undoneAt ?? "") ? a : b),
    undefined,
  );
  return {
    id: first.id,
    command: first.command,
    summary: `${"Undid: ".repeat(times)}${said}`,
    at: first.at,
    ...(last && undone.length === parts.length ? undoneOf(last, byId, kind) : {}),
    ...(last && undone.length < parts.length ? { partlyUndone: true } : {}),
    ...(times > 0
      ? {
          undid: {
            ...(first.undoesCommand ? { command: first.undoesCommand } : {}),
            summary: `${"Undid: ".repeat(times - 1)}${said}`,
          },
        }
      : {}),
    whole: { batchId: first.batchId, parts: parts.map((a) => a.id), items },
    ...itemsOf(parts),
  };
}

/**
 * Who undid a change and when (board R13-2 A). The stamp decides: the person's own window ("you")
 * or any other client, by the name it had then, each with its time. Without one (records written
 * before contract 0.16.0) the built words and no time: an agent or a tool found in the page read
 * so far undid it itself, else the person.
 */
function undoneOf(
  a: Activity,
  byId: ReadonlyMap<ActivityID, Activity>,
  kind: (a: Activity) => "agent" | "cli" | undefined,
): Pick<ActivityChange, "undone" | "undoneByName" | "undoneAt"> {
  const by = a.undoneByClient;
  if (by) {
    const at = a.undoneAt ? { undoneAt: a.undoneAt } : {};
    return by.clientKind === "app"
      ? { undone: "you", ...at }
      : { undone: "app", undoneByName: by.clientName ?? "", ...at };
  }
  const undoer = a.undoneBy ? byId.get(a.undoneBy) : undefined;
  return { undone: undoer && kind(undoer) ? "app" : "you" };
}

/**
 * Whose an activity is: agent or cli when the feed lists it, else undefined. The kind it carries
 * decides; an activity written before contract 0.10.0 carries none and takes its client's kind from
 * `clients.list`, so it leaves the feed when its client is removed.
 */
export function activityKind(
  clients: readonly Pick<ClientRecord, "id" | "kind">[],
): (a: Pick<Activity, "clientId" | "clientKind">) => "agent" | "cli" | undefined {
  const listed = new Map(clients.map((c) => [c.id, c.kind]));
  return (a) => {
    const k = a.clientKind ?? listed.get(a.clientId);
    return k === "agent" || k === "cli" ? k : undefined;
  };
}

/** Why an undo was refused, in a person's words: the reason the core gives, or its message. */
export function undoRefusal(error: unknown): string | null {
  const e = error as { code?: string; error?: { details?: { reason?: string } } } | null;
  if (e?.code !== "CONFLICT") return null;
  const reason = e.error?.details?.reason;
  if (reason === "changed_since") return "Something else changed these items since.";
  if (reason === "depends_on_later") return "Something was added to these items since.";
  return null;
}

/**
 * Undoes these activities one after another, newest first, in one batch, which takes it all back in
 * turn. One that is refused ends it, and what was undone before it stays so.
 */
async function undoEach(
  client: CoreClient,
  ids: readonly ActivityID[],
  batchId = newBatchId(),
): Promise<UndoTarget | null> {
  let any = false;
  for (const id of ids)
    any = (await undo(client, { kind: "activity", id }, batchId)) !== null || any;
  return any ? { kind: "batch", id: batchId } : null;
}
