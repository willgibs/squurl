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
import type { ClientsListResult, Event, PairingRequestID } from "@squurl/api/types";
import {
  type PairingLevel,
  type PairingRequestView,
  requestViews,
  scopesFor,
} from "./pairingRequest.ts";
import { type ReadStatus, ReadStore } from "./readStore.ts";

export interface PairingSnapshot {
  /** error: the last read failed. Nothing to show; the panel simply stays away. */
  status: ReadStatus;
  error: unknown;
  /** Every pending request, oldest first. */
  pending: readonly PairingRequestView[];
  /** The request to show now: the oldest one not dismissed. */
  current: PairingRequestView | null;
  /** The request whose answer is being sent. */
  answering: PairingRequestID | null;
}

export class PairingStore extends ReadStore<ClientsListResult, PairingSnapshot> {
  private waiting: readonly PairingRequestView[] = [];
  private answering: PairingRequestID | null = null;
  private readonly dismissed = new Set<PairingRequestID>();
  /** Requests answered here; hidden even if a read that started earlier still lists them. */
  private readonly answered = new Set<PairingRequestID>();
  /** The request Settings asked to see: shown next, ahead of older ones. */
  private reviewing: PairingRequestID | null = null;
  private reading = 0;

  protected compute(before: PairingSnapshot | null): PairingSnapshot {
    const pending = this.waiting.filter((r) => !this.answered.has(r.requestId));
    const offered = pending.filter((r) => !this.dismissed.has(r.requestId));
    const find = (id: PairingRequestID | null | undefined) =>
      offered.find((r) => r.requestId === id);
    return {
      status: this.status,
      error: this.error,
      pending,
      // The request on screen stays the current one while it is pending, whatever order the list
      // comes back in; only then does the oldest waiting one take its place.
      current: find(before?.current?.requestId) ?? find(this.reviewing) ?? offered[0] ?? null,
      answering: this.answering,
    };
  }

  protected async read(): Promise<ClientsListResult> {
    this.reading++;
    try {
      return await this.client.call("clients.list", {});
    } finally {
      this.reading--;
    }
  }

  protected take(answer: ClientsListResult): void {
    const live = new Set(answer.pending.map((r) => r.requestId));
    // Forget what the service no longer lists.
    for (const id of this.dismissed) if (!live.has(id)) this.dismissed.delete(id);
    for (const id of this.answered) if (!live.has(id)) this.answered.delete(id);
    if (this.reviewing && !live.has(this.reviewing)) this.reviewing = null;
    this.waiting = requestViews(answer.pending);
  }

  protected hears(event: Event): boolean {
    return (
      event.event === "client.pairingRequested" ||
      event.event === "client.pairingResolved" ||
      event.event === "client.presence"
    );
  }

  /**
   * The panel's timer: reads the list again while a request is shown, so the panel closes when
   * the request has gone even if no event said so. Skipped while a read is in flight (a slow
   * core never piles reads up) and when nothing is shown.
   */
  poll(): Promise<void> {
    if (this.disposed || this.reading > 0 || !this.getSnapshot().current) return Promise.resolve();
    return this.refresh();
  }

  /** Closes a request without answering: it stays pending, hidden until `reactivate`. */
  dismiss(id: PairingRequestID): void {
    this.dismissed.add(id);
    if (this.reviewing === id) this.reviewing = null;
    this.emit();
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
    this.emit();
    if (this.getSnapshot().pending.some((r) => r.requestId === id)) return Promise.resolve();
    return this.refresh();
  }

  /** The window became active: dismissed requests come back, and the list is read again. */
  reactivate(): Promise<void> {
    this.dismissed.clear();
    this.emit();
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
    if (this.answering || this.answered.has(id)) return;
    if (!this.getSnapshot().pending.some((r) => r.requestId === id)) {
      throw new Error("That request is no longer waiting.");
    }
    this.answering = id;
    this.emit();
    try {
      await this.client.call(
        "clients.answerPairing",
        answer.allow
          ? { requestId: id, allow: true, scopes: scopesFor(answer.level) }
          : { requestId: id, allow: false },
      );
    } catch (error) {
      this.answering = null;
      this.emit();
      // The request may have gone (answered elsewhere, or dropped): read the list again.
      void this.refresh();
      throw error;
    }
    this.answered.add(id);
    this.answering = null;
    this.emit();
    void this.refresh();
  }
}
