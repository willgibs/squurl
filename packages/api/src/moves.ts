// Bringing in whole folders of pictures (contract 1.1.0): the folders become collections. It reads
// the person's disk, so only the app and the command line may, whatever another client's scopes.
import { z } from "zod";
import { MOVE_NAMES_MAX, MOVE_PATHS_MAX } from "./limits.ts";
import { BatchID, CollectionID, ItemID, MoveID, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

export { MOVE_FILES_MAX, MOVE_NAMES_MAX, MOVE_PATHS_MAX, MOVE_WHOLE_MAX } from "./limits.ts";

const Count = z.int().nonnegative();

export const MoveState = named(
  "MoveState",
  z.enum(["looking", "ready", "moving", "taking_back", "ended", "cut_short"]),
  {
    description:
      "looking: the folders are being counted. ready: counted, and nothing is copied. moving: the files are coming in. taking_back: history.undo was asked for, and what the move brought is going, a part at a time (back says how far); it always comes to its end, after a quit too. ended: none comes any more (end says why). cut_short: Squurl ended while they came in; moves.start goes on.",
  },
);

export const MoveFound = named(
  "MoveFound",
  z.object({
    images: Count,
    videos: Count,
    pdfs: Count,
    /** The folders that hold at least one of them. */
    folders: Count,
    /** The size of all of them, in bytes. */
    bytes: Count,
  }),
  { description: "What a move brings in, counted so far while it is looking." },
);

export const MoveLeftOut = named(
  "MoveLeftOut",
  z.object({
    /** Files of a kind Squurl does not show. */
    other: Count,
    /** Files that are in iCloud, or another such service, and not on this Mac. */
    cloud: Count,
    /** Folders whose content is only there: nobody knows how many files they hold. */
    cloudFolders: Count,
    /** Symbolic links: what they point to is not looked at. */
    links: Count,
    /** Folders the Mac shows as one file: an app, a Photos library, an Eagle library. */
    packages: Count,
    /** Files and folders that could not be read, such as a folder macOS does not let Squurl see. */
    unreadable: Count,
  }),
  {
    description:
      "What a move leaves out, and why. Hidden files and Squurl's own library are passed over and not counted.",
  },
);

export const MoveBlock = named(
  "MoveBlock",
  z.enum(["nothing_found", "too_many_files", "no_room"]),
  {
    description:
      "Why a move that is ready cannot start. nothing_found: there is no picture, video or PDF. too_many_files: there are more than MOVE_FILES_MAX, and the counting stopped there. no_room: the library's disk has not enough room (room says how much).",
  },
);

export const MoveRoom = named(
  "MoveRoom",
  z.object({
    /** What has to be free on the library's disk, in bytes, with some to spare. */
    needed: Count,
    /** What is free. */
    free: Count,
  }),
);

export const MoveProgress = named(
  "MoveProgress",
  z.object({
    /** How many files the move brings in. */
    total: Count,
    /** How many it is through with: added, there and failed together. */
    done: Count,
    /** New items. */
    added: Count,
    /** Files the library had already. Each is in the collection of its folder now as well. */
    there: Count,
    /** Files that could not be added. */
    failed: Count,
  }),
);

export const MoveBack = named(
  "MoveBack",
  z.object({
    /** The items the move had brought in that were there when the undo was asked for. */
    total: Count,
    /** How many of them it is through with: gone, or found changed. */
    done: Count,
    /** Items and collections somebody changed while it ran: they stay. */
    stayed: Count,
  }),
  { description: "How far the taking back of a move is." },
);

export const MoveEnd = named(
  "MoveEnd",
  z.enum(["done", "stopped", "no_room", "folder_gone", "failed", "taken_back"]),
  {
    description:
      "done: every file was looked at. stopped: moves.stop ended it. no_room: the disk filled up. folder_gone: the folder or its disk went away. failed: the library could not be written to. In all of these what had come in stays, whole. taken_back: history.undo took back what it had brought.",
  },
);

export const Move = named(
  "Move",
  z.object({
    id: MoveID,
    state: MoveState,
    /** The names of the folders given, never their paths, in the order given, at most 20. */
    names: z.array(z.string().min(1).max(255)).min(1).max(20),
    /** How many folders were given. */
    given: z.int().min(1),
    /** The collection they were given to. */
    into: CollectionID.optional(),
    found: MoveFound,
    leftOut: MoveLeftOut,
    /** Set once they are counted. */
    room: MoveRoom.optional(),
    /** Set while the move is ready and moves.start would be refused. */
    blocked: MoveBlock.optional(),
    progress: MoveProgress,
    /** Set while it is taken back, and when it has been. */
    back: MoveBack.optional(),
    /** Everything it adds and changes is in this batch: history.undo takes it all back. */
    batchId: BatchID,
    startedAt: Timestamp.optional(),
    endedAt: Timestamp.optional(),
    /** Set when it has ended. */
    end: MoveEnd.optional(),
  }),
  { description: "Folders on their way into the library, or about to be." },
);

export const MovesLookParams = named(
  "MovesLookParams",
  z.object({
    /**
     * Absolute paths of folders, at least one, and of files dropped beside them. Files go into no
     * collection, or into `into`.
     */
    paths: z.array(z.string().min(1).max(1024)).min(1).max(MOVE_PATHS_MAX),
    /** The collection they are for: the folders become collections within it. */
    into: CollectionID.optional(),
  }),
);

export const MoveResult = named("MoveResult", z.object({ move: Move }));

export const MoveParams = named("MoveParams", z.object({ id: MoveID }), {
  description: "One move. Fails with NOT_FOUND when moves.list does not have it.",
});

export const MovesListParams = named("MovesListParams", z.object({}));

export const MovesListResult = named(
  "MovesListResult",
  z.object({
    /** The newest first. */
    moves: z.array(Move).max(20),
  }),
);

export const MoveFileGroup = named("MoveFileGroup", z.enum(["there", "failed"]), {
  description:
    "there: files the library had already. failed: files that could not be added. As MoveProgress counts them.",
});

export const MovesFilesParams = named(
  "MovesFilesParams",
  z.object({ id: MoveID, group: MoveFileGroup }),
);

export const MoveFile = named(
  "MoveFile",
  z.object({
    /** The file's name. */
    name: z.string().min(1).max(255),
    /** The name of the folder it lies in. */
    folder: z.string().min(1).max(255),
    /** The item that holds the same picture (group there). */
    itemId: ItemID.optional(),
  }),
);

export const MovesFilesResult = named(
  "MovesFilesResult",
  z.object({
    /** In the order they were come to: the first MOVE_NAMES_MAX of them. */
    files: z.array(MoveFile).max(MOVE_NAMES_MAX),
    /** True when there were more. */
    truncated: z.boolean(),
  }),
);
