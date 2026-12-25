// The shape of a file that the core measures only after it has saved it: a PDF, a video. Its place on
// a board is kept until then, or it would be put down in the usual shape (lateShapes.ts).
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

/** Longer than this no place is kept waiting: a thing not measured by then has the usual shape. */
const MOST_MS = 3000;
/** A file that turns out to have nothing to show is told by no event. */
const ASK_MS = 250;
/** The most that one `items.media` takes. */
const AT_ONCE = 50;

/** What it needs of `ItemRecords`. */
export interface Records {
  get(id: ItemID): Item | undefined;
  subscribe(fn: () => void): () => void;
}

/** Done once each record says its size, or none will come, or it takes too long. */
export async function measured(
  client: CoreClient,
  records: Records,
  ids: readonly ItemID[],
  most = MOST_MS,
): Promise<void> {
  const none = new Set<ItemID>();
  const waiting = () =>
    ids.filter((id) => {
      const item = records.get(id);
      return item !== undefined && item.width === 0 && MEASURED.has(item.kind) && !none.has(id);
    });
  let wake = () => {};
  const off = records.subscribe(() => wake());
  const end = Date.now() + most;
  try {
    for (let left = waiting(); left.length > 0 && Date.now() < end; left = waiting()) {
      const changed = new Promise<void>((done) => {
        wake = done;
        setTimeout(done, Math.min(ASK_MS, end - Date.now()));
      });
      const { missing } = await client.call("items.media", {
        ids: left.slice(0, AT_ONCE),
        variant: "thumbnail",
      });
      for (const id of missing) none.add(id);
      if (missing.length === 0) await changed;
    }
  } catch {
    // Then the shapes are the ones known by now.
  } finally {
    off();
  }
}

/** The kinds with a file of their own. */
export const MEASURED: ReadonlySet<Item["kind"]> = new Set(["image", "gif", "video", "file"]);
