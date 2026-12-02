// What agent apps are doing right now, for the toolbar's acorn (round 12, board 1, option A): who
// is working, with the command each ran last, and what agent apps did since this window opened.
//
// Only `agent.activity` and `client.presence` events feed it: they are what this window received,
// and nothing here is read back. The contract sends `agent.activity` when a request has been
// answered (reads included), so an app counts as working from its first event until two seconds
// after its last one, or until it disconnects. Who is connected, and pausing, are the clients
// store's; a change's words and its undo are the activity store's (the Agents page's own).
//
// The rows are what the library recorded (an event with an `activityId`), one row per batch: a
// change (its event says what it `touched`) or a read (no `touched`), which has no undo. A batch
// that changed something keeps its newest change's command and activity when a read joins it.
// Newest first, at most five.
import type { ActivityID, BatchID, ClientID, Event } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

/** How long an app still counts as working after its last command. */
export const AGENT_WORKING_MS = 2000;
/** How many rows "Just now" lists. */
export const AGENT_ROWS = 5;

/** Time for the store: tests and stories pass their own. */
export interface AgentClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const systemClock: AgentClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** An app with a command under way or just answered. */
export interface AgentAtWork {
  clientId: ClientID;
  /** As the event named it: untrusted. */
  name: string;
  /** The command it ran last. */
  command: string;
}

/** One thing agent apps did: a batch the library recorded, or a read the event put in words. */
export interface AgentRow {
  key: string;
  clientId: ClientID;
  /** Untrusted. */
  clientName: string;
  /** Its newest change, or with none its newest read: command, the event's words, activity. */
  command: string;
  summary?: string;
  activityId?: ActivityID;
  batchId?: BatchID;
  /** Only reads: nothing to undo, and no words but the history's (or the event's). */
  read: boolean;
  /** When this window received the newest command (the store's clock). */
  at: number;
}

export interface AgentWatchSnapshot {
  /** In the order they started working. */
  working: readonly AgentAtWork[];
  /** Newest first. */
  rows: readonly AgentRow[];
}

export interface AgentWatchOptions {
  clock?: AgentClock;
}

type ActivityEvent = Extract<Event, { event: "agent.activity" }>;

export class AgentWatch {
  private readonly clock: AgentClock;
  private readonly timers = new Map<ClientID, unknown>();
  private working: AgentAtWork[] = [];
  private rows: AgentRow[] = [];
  private reads = 0;
  private snap: AgentWatchSnapshot = { working: [], rows: [] };
  private readonly listeners = new Set<() => void>();
  private off: (() => void) | null = null;

  constructor(
    readonly client: CoreClient,
    options: AgentWatchOptions = {},
  ) {
    this.clock = options.clock ?? systemClock;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): AgentWatchSnapshot => this.snap;
  now = (): number => this.clock.now();

  start(): void {
    this.off = this.client.subscribe((event) => {
      if (event.event === "agent.activity") this.saw(event);
      else if (event.event === "client.presence" && !event.connected) this.stop(event.clientId);
    });
  }

  /** Agents were paused: nothing they send is answered, so none is working. */
  stopAll(): void {
    for (const id of [...this.timers.keys()]) this.stop(id, false);
    this.emit();
  }

  private saw(e: ActivityEvent): void {
    const at = this.clock.now();
    const old = this.timers.get(e.clientId);
    if (old !== undefined) this.clock.clearTimeout(old);
    this.timers.set(
      e.clientId,
      this.clock.setTimeout(() => this.stop(e.clientId), AGENT_WORKING_MS),
    );
    const was = this.working.findIndex((w) => w.clientId === e.clientId);
    const now: AgentAtWork = { clientId: e.clientId, name: e.clientName, command: e.command };
    this.working =
      was < 0 ? [...this.working, now] : this.working.map((w, i) => (i === was ? now : w));
    const row = rowOf(e, at, this.reads);
    if (row) {
      if (!row.activityId) this.reads++;
      const was = this.rows.find((r) => r.key === row.key);
      // A read in a batch that changed something: the row keeps its change, newest now.
      const next = was && !was.read && row.read ? { ...was, at } : row;
      this.rows = [next, ...this.rows.filter((r) => r.key !== row.key)].slice(0, AGENT_ROWS);
    }
    this.emit();
  }

  private stop(id: ClientID, emit = true): void {
    const t = this.timers.get(id);
    if (t === undefined) return;
    this.clock.clearTimeout(t);
    this.timers.delete(id);
    this.working = this.working.filter((w) => w.clientId !== id);
    if (emit) this.emit();
  }

  private emit(): void {
    this.snap = { working: this.working, rows: this.rows };
    for (const l of this.listeners) l();
  }

  dispose(): void {
    this.off?.();
    this.off = null;
    for (const t of this.timers.values()) this.clock.clearTimeout(t);
    this.timers.clear();
    this.listeners.clear();
  }
}

/**
 * What the library recorded is its batch's row; a change is told from a read by `touched` (the
 * contract sets it only for a change). A read nothing recorded is a row only with words of its own.
 */
function rowOf(e: ActivityEvent, at: number, reads: number): AgentRow | null {
  const base = {
    clientId: e.clientId,
    clientName: e.clientName,
    command: e.command,
    ...(e.summary ? { summary: e.summary } : {}),
    read: !e.touched,
    at,
  };
  if (e.activityId) {
    return {
      ...base,
      key: e.batchId ? `batch:${e.batchId}` : `activity:${e.activityId}`,
      activityId: e.activityId,
      ...(e.batchId ? { batchId: e.batchId } : {}),
    };
  }
  return e.summary ? { ...base, key: `read:${reads}` } : null;
}
