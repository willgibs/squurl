// Pairing requests waiting for the person's answer (docs/protocols/socket.md, "Pairing"). The
// list comes from `clients.list`; `client.pairingRequested`, `client.pairingResolved` and
// `client.presence` events, a reconnect and the window becoming active are hints to read it again
// (events are hints: a missed one is caught by the next read). While a request is on screen the
// panel also reads the list on a slow timer (`poll`), so a panel never outlives its request
// when nothing announces its end: a missed event, or a service that keeps a request pending
// after the asking program has gone and only drops it at expiry. Requests are shown one at a time, oldest first. Closing the panel without answering (Escape) only hides
// a request until the window next becomes active; the request stays pending in the service.
//
// A core without the app-level service refuses `clients.list`. That is not something to show:
// the store keeps what it had and reads again on the next hint.
import type { PairingRequest, PairingRequestID, Scope } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

/** What the panel offers. Each level includes the ones before it. */
export type PairingLevel = "read" | "add" | "organize";

/**
 * The scopes each level grants. Organize includes boards (`canvas`) since boards came; an app that
 * was given Organize before keeps what it was given until the person picks its level again.
 */
export function scopesFor(level: PairingLevel): Scope[] {
  if (level === "read") return ["read"];
  if (level === "add") return ["read", "add"];
  return ["read", "add", "organize", "canvas"];
}

/** A pairing request as the stores show it: `nameInUse` is always there (absent is false). */
export type PairingRequestView = PairingRequest & { nameInUse: boolean };

export function requestView(r: PairingRequest): PairingRequestView {
  return { ...r, nameInUse: r.nameInUse ?? false };
}

export interface PairingSnapshot {
  /** error: the last read failed. Nothing to show; the panel simply stays away. */
  status: "loading" | "ready" | "error";
  error: unknown;
  /** Every pending request, oldest first. */
  pending: readonly PairingRequestView[];
  /** The request to show now: the oldest one not dismissed. */
  current: PairingRequestView | null;
  /** The request whose answer is being sent. */
  answering: PairingRequestID | null;
}

const INITIAL: PairingSnapshot = {
  status: "loading",
  error: null,
  pending: [],
  current: null,
  answering: null,
};

export class PairingStore {
  private snap: PairingSnapshot = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly dismissed = new Set<PairingRequestID>();
  /** Requests answered here; hidden even if a read that started earlier still lists them. */
  private readonly answered = new Set<PairingRequestID>();
  /** The request Settings asked to see: shown next, ahead of older ones. */
  private reviewing: PairingRequestID | null = null;
  private unsubscribe: (() => void) | null = null;
  private offReconnect: (() => void) | null = null;
  private loads = 0;
  private inFlight = 0;
  private disposed = false;

  constructor(readonly client: CoreClient) {}

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): PairingSnapshot => this.snap;

  private set(patch: Partial<PairingSnapshot>): void {
    if (this.disposed) return;
    const next = { ...this.snap, ...patch };
    const pending = next.pending.filter((r) => !this.answered.has(r.requestId));
    next.pending = pending;
    // The request on screen stays the current one while it is pending, whatever order the list
    // comes back in; only then does the oldest waiting one take its place.
    const shown = this.snap.current;
    const kept = shown
      ? pending.find((r) => r.requestId === shown.requestId && !this.dismissed.has(r.requestId))
      : undefined;
    const asked = this.reviewing
      ? pending.find((r) => r.requestId === this.reviewing && !this.dismissed.has(r.requestId))
      : undefined;
    next.current = kept ?? asked ?? pending.find((r) => !this.dismissed.has(r.requestId)) ?? null;
    this.snap = next;
    for (const l of this.listeners) l();
  }

  /** Subscribes to events (before the first read, so nothing is missed) and reads the list. */
  async start(): Promise<void> {
    this.unsubscribe = this.client.subscribe((event) => {
      if (
        event.event === "client.pairingRequested" ||
        event.event === "client.pairingResolved" ||
        event.event === "client.presence"
      ) {
        void this.refresh();
      }
    });
    this.offReconnect = this.client.onReconnect?.(() => void this.refresh()) ?? null;
    await this.refresh();
  }

  /** Reads the pending list again. Only the latest read started may write. */
  async refresh(): Promise<void> {
    const n = ++this.loads;
    this.inFlight++;
    try {
      const res = await this.client.call("clients.list", {});
      if (n !== this.loads) return;
      const live = new Set(res.pending.map((r) => r.requestId));
      // Forget what the service no longer lists.
      for (const id of this.dismissed) if (!live.has(id)) this.dismissed.delete(id);
      for (const id of this.answered) if (!live.has(id)) this.answered.delete(id);
      if (this.reviewing && !live.has(this.reviewing)) this.reviewing = null;
      this.set({
        status: "ready",
        error: null,
        pending: oldestFirst(res.pending).map(requestView),
      });
    } catch (error) {
      if (n !== this.loads) return;
      // Keep what was shown; a later read may succeed. Never shown to the person.
      this.set({ status: this.snap.status === "ready" ? "ready" : "error", error });
    } finally {
      this.inFlight--;
    }
  }

  /**
   * The panel's timer: reads the list again while a request is shown, so the panel closes when
   * the request has gone even if no event said so. Skipped while a read is in flight (a slow
   * core never piles reads up) and when nothing is shown.
   */
  poll(): Promise<void> {
    if (this.disposed || this.inFlight > 0 || !this.snap.current) return Promise.resolve();
    return this.refresh();
  }

  /** Closes a request without answering: it stays pending, hidden until `reactivate`. */
  dismiss(id: PairingRequestID): void {
    this.dismissed.add(id);
    if (this.reviewing === id) this.reviewing = null;
    this.set({});
  }

  /**
   * Settings asks to see a waiting request (one closed with Escape, say): the panel shows it
   * next, with everything the panel does (the asking file, Read preselected, the arming delay).
   * This is the only way Settings can lead to an answer; it never answers itself. A request the
   * store has not read yet is looked for with a fresh read.
   */
  review(id: PairingRequestID): Promise<void> {
    this.dismissed.delete(id);
    this.reviewing = id;
    this.set({});
    if (this.snap.pending.some((r) => r.requestId === id)) return Promise.resolve();
    return this.refresh();
  }

  /** The window became active: dismissed requests come back, and the list is read again. */
  reactivate(): Promise<void> {
    this.dismissed.clear();
    this.set({});
    return this.refresh();
  }

  /**
   * Allows a request at a level, or declines it. Throws when the service refuses; the request
   * then stays pending and shown. Only one answer is sent at a time.
   */
  async answer(
    id: PairingRequestID,
    answer: { allow: true; level: PairingLevel } | { allow: false },
  ): Promise<void> {
    // A second press (a double click, a key held down) while one answer is on its way, or after
    // this request was answered, sends nothing.
    if (this.snap.answering || this.answered.has(id)) return;
    if (!this.snap.pending.some((r) => r.requestId === id)) {
      throw new Error("That request is no longer waiting.");
    }
    this.set({ answering: id });
    try {
      await this.client.call(
        "clients.answerPairing",
        answer.allow
          ? { requestId: id, allow: true, scopes: scopesFor(answer.level) }
          : { requestId: id, allow: false },
      );
    } catch (error) {
      this.set({ answering: null });
      // The request may have gone (answered elsewhere, or dropped): read the list again.
      void this.refresh();
      throw error;
    }
    this.answered.add(id);
    this.set({ answering: null });
    void this.refresh();
  }

  dispose(): void {
    this.loads++;
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.offReconnect?.();
    this.offReconnect = null;
    this.listeners.clear();
  }
}

function oldestFirst(list: readonly PairingRequest[]): PairingRequest[] {
  // Stable, so requests with the same time keep the service's order.
  const at = (r: PairingRequest) => Date.parse(r.requestedAt) || 0;
  return [...list].sort((a, b) => at(a) - at(b));
}
