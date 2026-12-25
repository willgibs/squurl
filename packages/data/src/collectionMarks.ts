// Collections an agent app changed, for the rail's dot and the line inside a collection (round 12,
// board 1, option A, w7 to w9). Only the `agent.activity` events this window receives feed it, and
// nothing is stored: after a restart no dot and no line remain.
//
// A change (its event says what it `touched`) by an agent or command-line app marks every
// collection it touched. While that app counts as working (AgentWatch, the toolbar's rule) the
// mark is Ember; afterwards it is neutral until the person opens the collection. A read never
// marks anything. Inside a collection, one line says what the newest session (batch) of an app
// added there (`collections.addItems`, or `items.add` into it); other changes give no line.
import type { ActivityID, BatchID, ClientID, CollectionID, Event } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { AgentWatch } from "./agentWatch.ts";

type ActivityEvent = Extract<Event, { event: "agent.activity" }>;

/** The commands that add items to a collection: the only ones the line speaks of. */
const ADDS: ReadonlySet<string> = new Set(["collections.addItems", "items.add"]);
/** What a collection keeps of its changes until it is left: enough for any one session. */
const KEEP = 200;

interface Touch {
  clientId: ClientID;
  clientName: string;
  batch: string;
  /** The session as the events named it; absent when they named none (`batch` is a stand-in). */
  batchId?: BatchID;
  activityId: ActivityID;
  items: number;
  added: boolean;
  at: number;
}

/** A rail row's dot. */
export interface CollectionMark {
  /** Ember: an app that changed it is working now. */
  working: boolean;
  /** The app the dot names (the newest to change it, a working one first). Untrusted. */
  clientName: string;
}

/** The line inside a collection (w9): what one app's newest session added there. */
export interface CollectionLine {
  clientId: ClientID;
  /** Untrusted. */
  clientName: string;
  /** The sum of `touched.items` of the additions counted. */
  items: number;
  /** When this window received the newest of them (the store's clock). */
  at: number;
  /** The session the events named, which `ItemFilter.batchId` takes; absent when they named none. */
  batchId?: BatchID;
  /** The activities counted: Undo undoes exactly these. */
  activityIds: readonly ActivityID[];
}

export interface CollectionMarksSnapshot {
  marks: ReadonlyMap<CollectionID, CollectionMark>;
}

export class CollectionMarks {
  /** What changed each collection since this window opened, or since the person last left it. */
  private readonly touches = new Map<CollectionID, Touch[]>();
  /** Changed while the person was elsewhere: the app that changed it last. */
  private readonly unseen = new Map<CollectionID, string>();
  /** What each app changed while it counts as working. */
  private readonly live = new Map<ClientID, Map<CollectionID, string>>();
  private current: CollectionID | null = null;
  private snap: CollectionMarksSnapshot = { marks: new Map() };
  private readonly listeners = new Set<() => void>();
  private offs: (() => void)[] = [];

  constructor(
    readonly client: CoreClient,
    readonly watch: AgentWatch,
  ) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): CollectionMarksSnapshot => this.snap;

  /** `before` as for the watch, which has heard it by now. */
  start(before: readonly Event[] = []): void {
    const heard = (e: Event) => {
      if (e.event === "agent.activity") this.saw(e);
    };
    if (before.length > 0) {
      before.forEach(heard);
      // Whoever worked then may have left since.
      this.sync();
    }
    this.offs = [
      this.client.subscribe(heard),
      // An app that stops working leaves neutral dots behind (or none where the person looks).
      this.watch.subscribe(() => this.sync()),
    ];
  }

  /**
   * The collection that is the current view now, or null. Opening one clears its dot; leaving one
   * forgets what changed it, so its line goes.
   */
  open(id: CollectionID | null): void {
    if (id === this.current) return;
    if (this.current) this.touches.delete(this.current);
    this.current = id;
    if (id) this.unseen.delete(id);
    this.emit();
  }

  /** The line a collection shows, or null: the newest addition's app and session, summed. */
  lineFor(id: CollectionID): CollectionLine | null {
    // One touch per activity: the newest event that named it.
    const all = [...new Map((this.touches.get(id) ?? []).map((t) => [t.activityId, t])).values()];
    const newest = all.findLast((t) => t.added);
    if (!newest) return null;
    // That app's newest session here must be the one that added (a later rename gives no line).
    const last = all.findLast((t) => t.clientId === newest.clientId);
    if (last?.batch !== newest.batch) return null;
    const counted = all.filter(
      (t) => t.added && t.clientId === newest.clientId && t.batch === newest.batch,
    );
    return {
      clientId: newest.clientId,
      clientName: newest.clientName,
      items: counted.reduce((n, t) => n + t.items, 0),
      at: newest.at,
      ...(newest.batchId ? { batchId: newest.batchId } : {}),
      activityIds: counted.map((t) => t.activityId),
    };
  }

  private saw(e: ActivityEvent): void {
    if (e.clientKind !== "agent" && e.clientKind !== "cli") return;
    const ids = e.touched?.collectionIds ?? [];
    if (!e.touched || !e.activityId || ids.length === 0) return;
    const touch: Touch = {
      clientId: e.clientId,
      clientName: e.clientName,
      batch: e.batchId ?? `activity:${e.activityId}`,
      ...(e.batchId ? { batchId: e.batchId } : {}),
      activityId: e.activityId,
      items: e.touched.items,
      added: ADDS.has(e.command),
      at: this.watch.now(),
    };
    const live = this.live.get(e.clientId) ?? new Map<CollectionID, string>();
    this.live.set(e.clientId, live);
    for (const id of ids) {
      const list = this.touches.get(id) ?? [];
      list.push(touch);
      this.touches.set(id, list.slice(-KEEP));
      if (id !== this.current) this.unseen.set(id, e.clientName);
      live.set(id, e.clientName);
    }
    // Not sync(): the watch may hear this event after us; it counts the app as working anyway.
    this.emit();
  }

  private sync(): void {
    const working = new Set(this.watch.getSnapshot().working.map((w) => w.clientId));
    for (const id of [...this.live.keys()]) if (!working.has(id)) this.live.delete(id);
    this.emit();
  }

  private emit(): void {
    const marks = new Map<CollectionID, CollectionMark>();
    for (const [id, clientName] of this.unseen) marks.set(id, { working: false, clientName });
    for (const changed of this.live.values()) {
      for (const [id, clientName] of changed) marks.set(id, { working: true, clientName });
    }
    const was = this.snap.marks;
    const same =
      was.size === marks.size &&
      [...marks].every(([id, m]) => {
        const o = was.get(id);
        return o?.working === m.working && o.clientName === m.clientName;
      });
    // A new snapshot each time (a line's count may have moved); the same marks while they hold.
    this.snap = { marks: same ? was : marks };
    for (const l of this.listeners) l();
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.listeners.clear();
  }
}
