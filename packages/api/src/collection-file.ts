// A collection saved as one file, "Smart ring.squurl" (contract 1.1.0), to be sent to somebody. Here is
// how one is made; opened and added it is a move (moves.ts). What the file holds and how it is laid out:
// docs/protocols/collection-file.md. Both write to or read from the person's disk or tell what is
// private in a collection, so only the app and the command line may, whatever another client's scopes.
import { z } from "zod";
import { CollectionID } from "./primitives.ts";
import { named } from "./registry.ts";

export { COLLECTION_FILE_BYTES_MAX, COLLECTION_FILE_ITEMS_MAX } from "./limits.ts";

const Count = z.int().nonnegative();

export const CollectionFileLeftOut = named(
  "CollectionFileLeftOut",
  z.object({
    /** Hidden items. */
    hidden: Count,
    /** Items whose file is not in the library's folder, or cannot be read. */
    missing: Count,
    /** Files of a kind Squurl does not show. */
    otherKinds: Count,
    /**
     * Pictures and videos that say where they were taken, in a way that cannot be taken out of them.
     * With `places` they come along.
     */
    places: Count,
  }),
  { description: "Items of a collection that do not go into its file, and why." },
);

export const CollectionsFileFactsParams = named(
  "CollectionsFileFactsParams",
  z.object({ id: CollectionID }),
);

export const CollectionsFileFactsResult = named(
  "CollectionsFileFactsResult",
  z.object({
    /** What goes into the file without `places`: of the collection and of those inside it, each once. */
    items: Count,
    /** About how large the file will be. */
    byteSize: Count,
    /** How many items have a note of their own, which stays out unless it is asked for. */
    notes: Count,
    /** How many have details, which stay out unless they are asked for. */
    details: Count,
    /**
     * How many have a description, which stays out unless it is asked for, whoever wrote it. One of a
     * picture the item no longer has never goes along, and is not counted.
     */
    descriptions: Count,
    /**
     * How many pictures and videos say where they were taken, those in `leftOut` included. That is
     * taken out unless it is asked for.
     */
    places: Count,
    leftOut: CollectionFileLeftOut,
  }),
);

export const CollectionsSaveFileParams = named(
  "CollectionsSaveFileParams",
  z.object({
    id: CollectionID,
    /**
     * Where the file is to be: an absolute path that ends in `.squurl` (INVALID with an issue
     * otherwise), in a folder that is there and outside the library.
     */
    path: z.string().min(2).max(1024).regex(/^\//),
    /** The notes on its items go along. A note that is an item always does. */
    notes: z.boolean().optional(),
    /** The details of its pictures go along. */
    details: z.boolean().optional(),
    /** What its pictures show goes along, each with who wrote it. */
    descriptions: z.boolean().optional(),
    /** Where its pictures and videos were taken stays in them. */
    places: z.boolean().optional(),
    /** A file that is there is written over. Never anything but a file. */
    replace: z.boolean().optional(),
  }),
);

export const CollectionsSaveFileResult = named(
  "CollectionsSaveFileResult",
  z.object({
    path: z.string().min(1),
    items: Count,
    byteSize: Count,
    leftOut: CollectionFileLeftOut,
    /**
     * Videos that went along although Squurl cannot tell whether they say where they were taken: it reads
     * that in MP4 and QuickTime files alone. 0 when `places` was asked for.
     */
    unchecked: Count,
  }),
);
