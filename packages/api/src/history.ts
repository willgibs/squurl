import { z } from "zod";
import {
  ActivityID,
  BatchID,
  BoardID,
  ClientID,
  ClientKind,
  CollectionID,
  SearchID,
  TagID,
  Timestamp,
} from "./primitives.ts";
import { named } from "./registry.ts";

export const ActivityTouched = named(
  "ActivityTouched",
  z.object({
    /** How many items the change added, edited, moved, tagged or took out of a collection. */
    items: z.int().nonnegative(),
    /** The collections it created, edited, deleted or changed the membership of. */
    collectionIds: z.array(CollectionID).max(20),
    /** The tags it attached, detached, created, edited, renamed or deleted. */
    tagIds: z.array(TagID).max(20),
    /**
     * The boards it created, renamed, trashed, restored or changed anything on (contract 1.1.0).
     * Absent when it touched none.
     */
    boardIds: z.array(BoardID).max(20).optional(),
    /**
     * The kept searches it made, changed, moved or deleted (contract 1.1.0). Absent when it touched
     * none.
     */
    searchIds: z.array(SearchID).max(20).optional(),
    /** True when a list was cut at 20. */
    truncated: z.boolean(),
  }),
  {
    description:
      "What a change touched, as ids: a client resolves the names it shows. Trashing or hiding an item does not touch the collections or boards it is in, and putting an item on a board does not touch the item.",
  },
);

export const ActivityRead = named(
  "ActivityRead",
  z.object({
    /** How many commands were merged into this activity: at least 1. */
    calls: z.int().min(1),
    /** How many items those commands returned, added up call by call. */
    items: z.int().nonnegative(),
  }),
  {
    description:
      "A read by an agent or the command line, counts only: nothing says which items were read, and the words of a search are not kept. A read joins the client's newest read of the same command when that read is less than 60 seconds old and the client has changed nothing since; it cannot be undone.",
  },
);

export const ClientStamp = named(
  "ClientStamp",
  z.object({
    clientId: ClientID,
    /**
     * The name the client had when the act was written, kept with it. On an act written before
     * contract 0.10.0 it is the client's name now, as far as the library knows it.
     */
    clientName: z.string().max(120).optional(),
    /**
     * The kind of the client when the act was written, kept with it (so it stays after the
     * client is removed). Absent only on acts written before contract 0.10.0.
     */
    clientKind: ClientKind.optional(),
  }),
  {
    description: "Who did it: the client's id and the name it had when the act was written.",
  },
);

export const Activity = named(
  "Activity",
  z.object({
    id: ActivityID,
    batchId: BatchID,
    clientId: ClientID,
    /**
     * The name the client had when the activity was written, kept with it. On an activity written
     * before contract 0.10.0 it is the client's name now, as far as the library knows it.
     */
    clientName: z.string().max(120).optional(),
    /**
     * The kind of the client when the activity was written, kept with it (so it stays after the
     * client is removed). Absent only on activities written before contract 0.10.0.
     */
    clientKind: ClientKind.optional(),
    /** The command, such as items.trash, history.undo or (a read) items.query. */
    command: z.string().max(64),
    /** One sentence per command, the same on every core (README, "Activity"). */
    summary: z.string().max(500).optional(),
    /** What the change touched. Absent on a read and on activities written before contract 0.10.0. */
    touched: ActivityTouched.optional(),
    /** Set when this activity is a read (contract 0.14.0): how many calls and items. */
    read: ActivityRead.optional(),
    at: Timestamp,
    /** Set when this activity is an undo. */
    undoes: ActivityID.optional(),
    /** The command of the activity this undo reversed, copied when the undo was recorded. */
    undoesCommand: z.string().max(64).optional(),
    /**
     * The sentence of the activity this undo reversed, copied when the undo was recorded; absent
     * when it had none.
     */
    undoesSummary: z.string().max(500).optional(),
    /** Set while this activity is undone. */
    undoneBy: ActivityID.optional(),
    /** When the activity was undone (with undoneBy). */
    undoneAt: Timestamp.optional(),
    /**
     * The client that undid it, with its name and kind then, as an activity names its client
     * (with undoneBy).
     */
    undoneByClient: ClientStamp.optional(),
    /** How many items this activity deleted forever (items.deleteForever, items.emptyTrash, trash.expire). */
    deleted: z.int().nonnegative().optional(),
    /** How many boards this activity deleted forever (boards.deleteForever, trash.expire). */
    deletedBoards: z.int().nonnegative().optional(),
    /**
     * Set when history.undo cannot take this activity back, with the CONFLICT reason it answers.
     * deleted_forever: it deleted items or boards forever. needs_deleted_item: it changed an item,
     * or put one on a board, that has since been deleted forever. needs_deleted_board: it changed
     * a board that has. bring_in_again: it took back a large move (contract 1.1.0); the folder can
     * be brought in again.
     */
    cannotUndo: named(
      "ActivityCannotUndo",
      z.enum(["deleted_forever", "needs_deleted_item", "needs_deleted_board", "bring_in_again"]),
    ).optional(),
  }),
);

export const HistoryListParams = named(
  "HistoryListParams",
  z.object({
    batchId: BatchID.optional(),
    clientId: ClientID.optional(),
    /** Only activities older than this one (for paging). */
    before: ActivityID.optional(),
    limit: z.int().min(1).max(500).optional(),
    /** Only activities that changed the library (reads are left out). */
    changes: z.boolean().optional(),
  }),
);

export const HistoryListResult = named(
  "HistoryListResult",
  z.object({
    /** Newest first. */
    activities: z.array(Activity),
    hasMore: z.boolean(),
  }),
);

export const UndoTarget = named(
  "UndoTarget",
  z.discriminatedUnion("kind", [
    named("UndoActivity", z.object({ kind: z.literal("activity"), id: ActivityID })),
    named("UndoBatch", z.object({ kind: z.literal("batch"), id: BatchID })),
  ]),
  {
    description:
      'One activity, or every not-yet-undone activity in a batch (newest first); an undo in the batch of another activity in it is skipped too, since the two cancel out. A client other than the app or the CLI may name only its own activity, or a batch whose every activity is its own; otherwise SCOPE_DENIED (details.reason "not_own_activity") and nothing changes.',
  },
);

export const HistoryUndoParams = named(
  "HistoryUndoParams",
  z.object({
    target: UndoTarget,
    /**
     * Also remove what other clients added later on top of the undone change (an agent's tags on
     * an item whose add is undone); that cascade is itself undoable. Without it the core fails
     * with CONFLICT (details.reason "depends_on_later"). Records edited since the change always
     * fail with CONFLICT "changed_since", force or not: undo never overwrites later edits.
     * Only the app and the CLI may force; any other client gets SCOPE_DENIED
     * (details.reason "force_not_allowed").
     */
    force: z.boolean().optional(),
  }),
);

export const HistoryUndoResult = named(
  "HistoryUndoResult",
  z.object({
    /** The activities that were undone. */
    undone: z.array(ActivityID),
    /** The new activities recording the undo; undoing them redoes the change. */
    activityIds: z.array(ActivityID),
  }),
);
