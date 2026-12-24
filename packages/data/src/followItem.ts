// One save's record, kept as the core has it, for what shows a single save for as long as a person
// looks at it: the focused view with its Inspector, the picture a search is like.
import type { Item, ItemID } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import type { ItemChange } from "./library.ts";
import { type Clock, systemClock } from "./reading.ts";
import { Retry } from "./retry.ts";

/**
 * Reads the record now and after every change that may have touched it, one read at a time, and
 * hands it over (null: there is none any more). A read that fails is tried again, ever more rarely,
 * so a name changed elsewhere is never missed for good. Returns what stops it.
 */
export function followItem(
  client: CoreClient,
  events: { onItemsChanged(fn: (change: ItemChange) => void): () => void } | null,
  id: ItemID,
  take: (item: Item | null) => void,
  clock: Clock = systemClock,
): () => void {
  let stopped = false;
  let reading = false;
  let owed = false;
  const read = () => {
    retry.stop();
    owed = reading;
    if (reading) return;
    reading = true;
    void client
      .call("items.get", { ids: [id] })
      .then(
        ({ items }) => items[0] ?? null,
        (e: unknown) => {
          if (e instanceof CoreError && e.code === "NOT_FOUND") return null;
          throw e;
        },
      )
      .then(
        (item) => {
          retry.done();
          // What a change asked for meanwhile is newer.
          if (!stopped && !owed) take(item);
        },
        () => {
          if (!stopped && !owed) retry.later();
        },
      )
      .then(() => {
        reading = false;
        if (owed && !stopped) read();
      });
  };
  const retry = new Retry(clock, read);
  const off = events?.onItemsChanged((c) => {
    if (c.truncated || c.itemIds.includes(id)) read();
  });
  read();
  return () => {
    stopped = true;
    retry.stop();
    off?.();
  };
}
