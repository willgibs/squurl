import type { NodeID } from "@squurl/api/types";

/** Crockford's alphabet, as the contract's ids are written: `nod_` and a ULID. */
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** An id for a new thing on a board, made here so that it shows before the core has answered. */
export function newNodeID(now: number = Date.now()): NodeID {
  let time = "";
  for (let t = now, i = 0; i < 10; i++, t = Math.floor(t / 32)) time = LETTERS[t % 32] + time;
  const random = crypto.getRandomValues(new Uint8Array(16));
  return `nod_${time}${Array.from(random, (b) => LETTERS[b % 32]).join("")}` as NodeID;
}
