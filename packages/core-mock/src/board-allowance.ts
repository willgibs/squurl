// How much each agent, and the command line, may change on boards (packages/api/README.md, "How much
// one agent may change"). The person in the app is not counted. The real core counts the bytes it
// keeps of a change; the mock counts its own journal, so the two agree closely, not to the byte.
import { BOARD_BYTES_AT_ONCE, BOARD_BYTES_PER_DAY } from "@squurl/api";
import type { ClientID, ClientKind } from "@squurl/api/types";
import { MockError, type RowOp } from "./store.ts";

const PER_MS = BOARD_BYTES_PER_DAY / 86_400_000;
const utf8 = new TextEncoder();

/** What a change keeps: how each row was before it and is after it, once, however often written. */
function kept(ops: readonly RowOp[]): number {
  const rows = new Map<string, { before: unknown; after: unknown }>();
  for (const { entity, key, before, after } of ops) {
    const id = `${entity} ${key}`;
    const row = rows.get(id);
    if (row) row.after = after;
    else rows.set(id, { before, after });
  }
  return utf8.encode(JSON.stringify([...rows])).length;
}

export class BoardAllowance {
  /** What each client has left; below 0 after a change that took more than there was. */
  readonly #left = new Map<ClientID, { bytes: number; at: number }>();

  /**
   * Refuses a client that has nothing left. One that has anything left may make its whole change:
   * no change is ever done in part, and none is too large to be made at all.
   */
  check(client: { id: ClientID; kind: ClientKind }, now: number): void {
    if (client.kind !== "agent" && client.kind !== "cli") return;
    const left = this.#left.get(client.id) ?? { bytes: BOARD_BYTES_AT_ONCE, at: now };
    // Time that went backwards makes nothing good, and time goes on from here.
    const more = Math.max(now - left.at, 0) * PER_MS;
    const bytes = Math.min(BOARD_BYTES_AT_ONCE, left.bytes + more);
    this.#left.set(client.id, { bytes, at: now });
    if (bytes >= 1) return;
    const retryAfterMs = Math.ceil((1 - bytes) / PER_MS);
    throw new MockError(
      "RATE_LIMITED",
      `this client has changed as much on boards as it may for now; wait ${retryAfterMs} ms`,
      { reason: "board_changes", retryAfterMs },
    );
  }

  /** Takes what a change to a board keeps. `check` came before it. */
  take(client: { id: ClientID; kind: ClientKind }, ops: readonly RowOp[]): void {
    const left = this.#left.get(client.id);
    if (left && touchesBoards(ops)) left.bytes -= kept(ops);
  }
}

export function touchesBoards(ops: readonly RowOp[]): boolean {
  return ops.some((op) => op.entity === "board" || op.entity === "board_node");
}
