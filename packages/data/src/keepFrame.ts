// A frame of a video, or of an animated picture, kept as a picture of its own: an `items.add` like
// any other, with what tells where it is from. All of it is one batch, so one Undo takes it back.

import type { CollectionRef, Item, ItemID, UndoTarget } from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import { addToCollection } from "./actions.ts";
import { toBase64 } from "./ingest.ts";
import { undo, undoOf } from "./undo.ts";

export interface FramePicture {
  bytes: Uint8Array;
  mime: "image/png" | "image/jpeg";
  /** What it is called, and its file. */
  title: string;
  fileName: string;
}

export type KeptFrame =
  | { status: "added"; id: ItemID; undo?: UndoTarget; into?: CollectionRef }
  /** The library has this very frame. */
  | { status: "duplicate"; id: ItemID; trashed: boolean; hidden: boolean };

/**
 * Keeps `picture`, a frame of `from`, where `from` is: in its collections, and hidden if it is. Not
 * its tags, which were given to how it moves. Throws when the core refuses the picture; then
 * nothing is left of it.
 */
export async function keepFrame(
  client: CoreClient,
  from: Item,
  picture: FramePicture,
): Promise<KeptFrame> {
  const batchId = newBatchId();
  const [first, ...others] = from.collectionIds;
  const { outcomes, activityId, collection } = await client.call(
    "items.add",
    {
      inputs: [
        {
          kind: "data",
          mime: picture.mime,
          base64: toBase64(picture.bytes),
          title: picture.title.slice(0, 500),
          fileName: picture.fileName.slice(-255),
          ...(from.sourceUrl ? { sourceUrl: from.sourceUrl } : {}),
          ...(from.sourceTitle ? { sourceTitle: from.sourceTitle } : {}),
          ...(from.author ? { author: from.author } : {}),
        },
      ],
      ...(first ? { collectionId: first } : {}),
    },
    { batchId },
  );
  const became = outcomes[0];
  if (!became) throw new Error("nothing was added");
  if (became.status === "failed") throw new Error(became.error.message);
  const { id } = became;
  // One that was there and went to the collection that takes new items is kept as a new one is.
  const isNew = became.status === "added" || became.filed;
  if (became.status === "duplicate" && !isNew)
    return { status: "duplicate", id, trashed: became.trashed, hidden: became.hidden };
  const back = undoOf(batchId, activityId ? [activityId] : []);
  if (from.hiddenAt !== undefined) {
    // What was hidden does not come into sight by a frame of it.
    try {
      await client.call("items.hide", { ids: [id] }, { batchId });
    } catch (error) {
      if (back.undo) await undo(client, back.undo);
      throw error;
    }
  }
  // Left out of one of them (it was deleted meanwhile), it is kept all the same.
  for (const other of others) await addToCollection(client, other, [id], batchId).catch(() => {});
  // The video's own collections go without saying.
  return { status: "added", id, ...back, ...(collection && !first ? { into: collection } : {}) };
}
