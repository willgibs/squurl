// Saves who made what is saved, as the person writes it: for the one on the stage, or for several at
// once. It comes with what asks for the name, the Inspector and the dialog.
import type { ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { PartialChangeError, setAuthor } from "@squurl/data";
import { errorText, plural } from "./messages.ts";
import type { Saving } from "./saveDescription.ts";
import type { Toast } from "./useUndoLog.ts";

/** null takes the name away. Resolves once the stage has the record as the core now holds it. */
export async function saveMaker(
  { client, take, toast }: Saving,
  id: ItemID,
  name: string | null,
): Promise<void> {
  try {
    const r = await client.call("items.update", { id, author: name });
    take(id, r.item);
    if (r.activityId)
      toast(name === null ? "Removed the maker" : "Saved the maker", [r.activityId]);
  } catch (e) {
    toast(`Could not save the maker: ${errorText(e)}`);
    throw e;
  }
}

/** The same for all of these, taken back by one Undo. */
export async function saveMakers(
  { client, toast }: { client: CoreClient; toast: Toast },
  ids: readonly ItemID[],
  name: string | null,
): Promise<void> {
  const done = (count: number) =>
    `${name === null ? "Removed" : "Set"} the maker of ${plural(count, "item")}`;
  try {
    const r = await setAuthor(client, ids, name);
    toast(done(ids.length), r.undo);
  } catch (e) {
    if (e instanceof PartialChangeError)
      toast(
        `${done(e.doneIds.length)}. ${plural(e.requested - e.doneIds.length, "item")} could not be changed: ${errorText(e)}`,
        e.done.undo,
      );
    else toast(`Could not save the maker: ${errorText(e)}`);
  }
}
