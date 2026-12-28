// Items' records for what draws items it only knows by id (a board, its cover): asked for as they
// are wanted, many in one call, kept, and read again when a change touches them.
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { ItemChange } from "./library.ts";
import { chunk, LIMITS } from "./limits.ts";

export class ItemRecords {
  private readonly records = new Map<ItemID, Item>();
  /** Asked for and not answered yet; and every one ever wanted, which is read again on a change. */
  private readonly asked = new Map<ItemID, Promise<void>>();
  private readonly wanted = new Set<ItemID>();
  private readonly queue = new Set<ItemID>();
  private flushing: Promise<void> | null = null;
  /** The number of the read each item's record is from: answers can overtake each other. */
  private readonly from = new Map<ItemID, number>();
  private reads = 0;
  private readonly listeners = new Set<(ids: ReadonlySet<ItemID>) => void>();
  private readonly off: () => void;
  private disposed = false;

  constructor(
    private readonly client: CoreClient,
    events: { onItemsChanged(fn: (change: ItemChange) => void): () => void } | null = null,
  ) {
    this.off = events?.onItemsChanged((c) => this.onChange(c)) ?? (() => {});
  }

  get(id: ItemID): Item | undefined {
    return this.records.get(id);
  }

  /** Reads those not known yet; resolves once they are, or could not be. */
  async want(ids: Iterable<ItemID>): Promise<void> {
    const waits = new Set<Promise<void>>();
    for (const id of ids) {
      this.wanted.add(id);
      if (this.records.has(id)) continue;
      const asked = this.asked.get(id);
      if (asked) waits.add(asked);
      else this.queue.add(id);
    }
    if (this.queue.size > 0) waits.add(this.flush());
    await Promise.all(waits);
  }

  /** Hears which records came or changed. */
  subscribe(fn: (ids: ReadonlySet<ItemID>) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  dispose(): void {
    this.disposed = true;
    this.off();
    this.listeners.clear();
  }

  private onChange(c: ItemChange): void {
    const ids = c.truncated ? [...this.wanted] : c.itemIds.filter((id) => this.wanted.has(id));
    if (ids.length === 0) return;
    for (const id of ids) this.queue.add(id);
    void this.flush();
  }

  /** What is asked for in one turn goes in one call. */
  private flush(): Promise<void> {
    this.flushing ??= Promise.resolve().then(() => {
      this.flushing = null;
      const ids = [...this.queue];
      this.queue.clear();
      return Promise.all(chunk(ids, LIMITS.getIds).map((part) => this.read(part))).then(() => {});
    });
    return this.flushing;
  }

  private read(ids: readonly ItemID[]): Promise<void> {
    this.reads += 1;
    const turn = this.reads;
    const reading = this.client.call("items.get", { ids: [...ids] }).then(
      ({ items }) => {
        if (this.disposed) return;
        // One asked for before the last that answered is as the item was before it changed.
        const got = new Set(ids.filter((id) => turn > (this.from.get(id) ?? 0)));
        if (got.size === 0) return;
        for (const id of got) {
          this.from.set(id, turn);
          this.records.delete(id);
        }
        for (const item of items) if (got.has(item.id)) this.records.set(item.id, item);
        for (const fn of [...this.listeners]) fn(got);
      },
      () => {
        // The next change, or the next who wants them, asks again.
      },
    );
    for (const id of ids) this.asked.set(id, reading);
    void reading.finally(() => {
      for (const id of ids) if (this.asked.get(id) === reading) this.asked.delete(id);
    });
    return reading;
  }
}
