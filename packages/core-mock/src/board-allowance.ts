// How much each agent, and the command line, may change on boards (packages/api/README.md, "How much
// one agent may change"). The person in the app is not counted.
import { BOARD_CHANGES_AT_ONCE, BOARD_CHANGES_PER_DAY } from "@squurl/api";
import type { ClientID, ClientKind } from "@squurl/api/types";
import { MockError, type RowOp } from "./store.ts";

const PER_MS = BOARD_CHANGES_PER_DAY / 86_400_000;

export class BoardAllowance {
  /** What each client has left; below 0 after a change that took more than there was. */
  readonly #left = new Map<ClientID, { things: number; at: number }>();

  /**
   * Refuses a client that has nothing left. One that has anything left may make its whole change:
   * no change is ever done in part, and none is too large to be made at all.
   */
  check(client: { id: ClientID; kind: ClientKind }, now: number): void {
    if (client.kind !== "agent" && client.kind !== "cli") return;
    const things = this.#things(client.id, now);
    if (things >= 1) return;
    const retryAfterMs = Math.ceil((1 - things) / PER_MS);
    throw new MockError(
      "RATE_LIMITED",
      `this client has changed as many things on boards as it may for now; wait ${retryAfterMs} ms`,
      { reason: "board_changes", retryAfterMs },
    );
  }

  /** Takes what a change changed. */
  take(client: { id: ClientID; kind: ClientKind }, ops: readonly RowOp[], now: number): void {
    if (client.kind !== "agent" && client.kind !== "cli") return;
    const count = ops.filter((op) => op.entity === "board_node").length;
    if (count > 0) {
      this.#left.set(client.id, { things: this.#things(client.id, now) - count, at: now });
    }
  }

  #things(client: ClientID, now: number): number {
    const left = this.#left.get(client);
    if (!left) return BOARD_CHANGES_AT_ONCE;
    const more = Math.max(now - left.at, 0) * PER_MS;
    return Math.min(BOARD_CHANGES_AT_ONCE, left.things + more);
  }
}
