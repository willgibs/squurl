// What follows the Trash's questions: the deletion, the rows that leave the grid, the Trash's line
// while a long one is under way, and the toast at the end.
import type { Board, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { deleteForever, emptyTrash, type ItemQuery, PartialChangeError } from "@squurl/data";
import { errorText, plural } from "./messages.ts";
import type { TrashAsk } from "./Trash.tsx";
import { deletedForever, deletingText, notAllDeleted } from "./trashWords.ts";
import type { Toast } from "./useUndoLog.ts";

/** A deletion done sooner than this shows nothing but its toast. */
const LONG_MS = 500;

/** The deletions of one library that are under way. */
interface Under {
  running: number;
  /** How many items the Trash will still hold once they are done. */
  rest: number;
}
const under = new WeakMap<CoreClient, Under>();

/** A long deletion, for the Trash's line: its words, by how many items the Trash holds now. */
export interface Deleting {
  on: CoreClient;
  words(inTrash: number): string;
}

/** Does what the person answered. Never rejects: a failure is said in the toast. */
export async function answerTrash(
  ask: TrashAsk,
  o: {
    client: CoreClient;
    /** The rows that show. */
    items: ItemQuery | null;
    /** How many items the Trash holds, and the boards there. */
    count: number;
    boards: readonly Board[];
    toast: Toast;
    announce(text: string): void;
    /** What the Trash's line says from now on; null when nothing is under way in `on`. */
    show(on: CoreClient, deleting: Deleting | null): void;
  },
): Promise<void> {
  const { client, items, count, boards, toast } = o;
  // Those that came to the Trash after the question was answered are not deleted.
  const rows = items?.rows().map((r) => r[0]) ?? [];
  const leave = (ids: readonly ItemID[]) => {
    if (items && ids.length > 0) items.commit(items.removeOptimistic(ids));
  };
  const now = under.get(client) ?? { running: 0, rest: count };
  under.set(client, now);
  now.running++;
  now.rest = ask.kind === "empty" ? 0 : Math.max(0, now.rest - ask.ids.length);
  const long = setTimeout(() => {
    const { rest } = now;
    o.show(client, { on: client, words: (inTrash) => deletingText(rest === 0, inTrash - rest) });
    o.announce(deletingText(rest === 0));
  }, LONG_MS);
  try {
    if (ask.kind === "empty") {
      const deleted = await emptyTrash(client);
      leave(rows);
      // `items.emptyTrash` leaves the boards.
      const ids = boards.map((b) => b.id);
      const gone = ids.length ? (await client.call("boards.deleteForever", { ids })).deleted : 0;
      toast(deletedForever(deleted, gone));
    } else {
      const r = await deleteForever(client, ask.ids);
      leave(r.deletedIds);
      toast(deletedForever(r.deleted));
    }
  } catch (e) {
    if (e instanceof PartialChangeError) leave(e.doneIds);
    // The core deletes in parts, so some may be gone, whichever command failed.
    const left = await client.call("library.info", {}).then(
      (info) => info.trashCount,
      () => null,
    );
    if (left === count) {
      const what =
        ask.kind === "empty" ? "empty the Trash" : `delete ${plural(ask.ids.length, "item")}`;
      toast(`Could not ${what}: ${errorText(e)}`);
    } else if (left === null) {
      toast(`Not everything could be deleted: ${errorText(e)}`);
    } else if (ask.kind === "empty") {
      toast(notAllDeleted({ items: left, boards: boards.length }));
    } else toast(notAllDeleted());
  } finally {
    clearTimeout(long);
    if (--now.running === 0) {
      under.delete(client);
      o.show(client, null);
    }
  }
}
