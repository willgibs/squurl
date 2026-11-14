// Pairing requests waiting for the person's answer (docs/protocols/socket.md, "Pairing"). The
// list comes from `clients.list`; `client.presence` events and the window becoming active are
// hints to read it again (events are hints: a missed one is caught by the next read). Requests
// are shown one at a time, oldest first. Closing the panel without answering (Escape) only hides
// a request until the window next becomes active; the request stays pending in the service.
import type { PairingRequest, PairingRequestID, Scope } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

/** What the panel offers. Each level includes the ones before it. */
export type PairingLevel = "read" | "add" | "organize";

/** The scopes each level grants. */
export function scopesFor(level: PairingLevel): Scope[] {
  if (level === "read") return ["read"];
  if (level === "add") return ["read", "add"];
  return ["read", "add", "organize"];
}

export interface PairingSnapshot {
  status: "loading" | "ready" | "error";
  error: unknown;
  /** Every pending request, oldest first. */
  pending: readonly PairingRequest[];
  /** The request to show now: the oldest one not dismissed. */
  current: PairingRequest | null;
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
  private unsubscribe: (() => void) | null = null;
  private loads = 0;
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
    next.current = pending.find((r) => !this.dismissed.has(r.requestId)) ?? null;
    this.snap = next;
    for (const l of this.listeners) l();
  }

  /** Subscribes to events (before the first read, so nothing is missed) and reads the list. */
  async start(): Promise<void> {
    this.unsubscribe = this.client.subscribe((event) => {
      if (event.event === "client.presence") void this.refresh();
    });
    await this.refresh();
  }

  /** Reads the pending list again. Only the latest read started may write. */
  async refresh(): Promise<void> {
    const n = ++this.loads;
    try {
      const res = await this.client.call("clients.list", {});
      if (n !== this.loads) return;
      const live = new Set(res.pending.map((r) => r.requestId));
      // Forget what the service no longer lists.
      for (const id of this.dismissed) if (!live.has(id)) this.dismissed.delete(id);
      for (const id of this.answered) if (!live.has(id)) this.answered.delete(id);
      this.set({ status: "ready", error: null, pending: res.pending });
    } catch (error) {
      if (n !== this.loads) return;
      // Keep what was shown; a later read may succeed.
      this.set({ status: this.snap.status === "ready" ? "ready" : "error", error });
    }
  }

  /** Closes a request without answering: it stays pending, hidden until `reactivate`. */
  dismiss(id: PairingRequestID): void {
    this.dismissed.add(id);
    this.set({});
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
    if (this.snap.answering) throw new Error("Another answer is being sent.");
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
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.listeners.clear();
  }
}
