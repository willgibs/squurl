import type { BatchID } from "@squurl/api/types";

/** The digits of a ULID (Crockford's base 32). */
const DIGITS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A new batch for one action of a person. Every call the action takes carries it
 * (`CallOptions.batchId`), so one `history.undo` takes the whole action back or none of it.
 */
export function newBatchId(): BatchID {
  let time = "";
  for (let t = Date.now(); time.length < 10; t = Math.floor(t / 32)) time = DIGITS[t % 32] + time;
  const chance = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => DIGITS[b % 32]);
  return `bat_${time}${chance.join("")}` as BatchID;
}
