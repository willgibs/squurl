// Push events from the core to connected clients. They carry positions and ids, not records:
// clients refetch what they show.
import { z } from "zod";
import { Board, BoardItem, BoardNode } from "./boards.ts";
import { PairingOutcome, PairingRequest, PairingRequestID } from "./clients.ts";
import { CollectionRef } from "./collections.ts";
import { ActivityTouched } from "./history.ts";
import { WatchedFolderKind } from "./inbox.ts";
import { MediaVariant } from "./items.ts";
import { BOARD_EVENT_NODES_MAX } from "./limits.ts";
import { Move } from "./moves.ts";
import { EarlierLibrary, LibraryPlace } from "./place.ts";
import {
  ActivityID,
  BatchID,
  BoardID,
  ClientID,
  ClientKind,
  ItemID,
  MoveID,
  NodeID,
  Timestamp,
  WatchedFolderID,
} from "./primitives.ts";
import { named } from "./registry.ts";
import { ChangeEntity, SyncCursor } from "./sync.ts";

export const JobState = named("JobState", z.enum(["queued", "running", "done", "failed"]));

export const Event = named(
  "Event",
  z.discriminatedUnion("event", [
    named(
      "ChangesEvent",
      z.object({
        event: z.literal("changes"),
        at: Timestamp,
        /** The feed now reaches this position; call sync.changes to read up to it. */
        cursor: SyncCursor,
        entities: z.array(ChangeEntity),
        /** Items touched, up to 1000; truncated is true when there were more. */
        itemIds: z.array(ItemID).max(1000),
        truncated: z.boolean(),
        clientId: ClientID,
        activityId: ActivityID,
      }),
    ),
    named(
      "JobProgressEvent",
      z.object({
        event: z.literal("job.progress"),
        at: Timestamp,
        jobId: z.int().nonnegative(),
        /** What the job does, such as thumbnails, import or ocr. */
        kind: z.string().min(1).max(64),
        state: JobState,
        done: z.int().nonnegative(),
        total: z.int().nonnegative(),
        message: z.string().max(500).optional(),
      }),
    ),
    named(
      "AgentActivityEvent",
      z.object({
        event: z.literal("agent.activity"),
        at: Timestamp,
        clientId: ClientID,
        clientName: z.string().max(120),
        clientKind: ClientKind,
        command: z.string().max(64),
        summary: z.string().max(500).optional(),
        /**
         * Set when the command changed the library, or when it was a read the library records
         * (the activity it was recorded in, merged or new; README, "Activity").
         */
        activityId: ActivityID.optional(),
        batchId: BatchID.optional(),
        /** Set when the command changed the library: what the activity `activityId` touched. */
        touched: ActivityTouched.optional(),
      }),
    ),
    named(
      "BoardChangedEvent",
      z.object({
        event: z.literal("board.changed"),
        at: Timestamp,
        boardId: BoardID,
        /**
         * The board right after this change, without a preview: its rev is `rev`. Absent once it is
         * gone: deleted forever, or its creation undone.
         */
        board: Board.optional(),
        /** The board's rev after this change and before it. */
        rev: z.int().nonnegative(),
        previousRev: z.int().nonnegative(),
        clientId: ClientID,
        activityId: ActivityID,
        /**
         * Everything added or changed, whole and as it stood right after this change, in the order
         * it was first touched.
         */
        nodes: z.array(BoardNode).max(BOARD_EVENT_NODES_MAX),
        removedIds: z.array(NodeID).max(BOARD_EVENT_NODES_MAX),
        /** Every item the nodes show, once each. */
        items: z.array(BoardItem).max(BOARD_EVENT_NODES_MAX),
        /** True when more changed than fits: nodes, removedIds and items are then empty. */
        truncated: z.boolean(),
      }),
    ),
    named(
      "MediaReadyEvent",
      z.object({
        event: z.literal("media.ready"),
        at: Timestamp,
        /**
         * Items whose derived media (thumbnails, placeholder color, pixel size) became
         * available, coalesced, up to 1000; truncated is true when there were more. Derived media
         * is not in the change feed, so refetch these items' rows, records and images.
         */
        itemIds: z.array(ItemID).max(1000),
        truncated: z.boolean(),
        /** The variants that became available across those items. */
        variants: z.array(MediaVariant).max(3),
      }),
    ),
    named(
      "AnalysisReadyEvent",
      z.object({
        event: z.literal("analysis.ready"),
        at: Timestamp,
        /**
         * Items whose analysis (palette and the text read from the picture) left pending, done
         * or failed, or PDFs whose pages were counted or their words read (contract 1.1.0),
         * coalesced, up to 1000; truncated is true when there were more. Analysis is not in the
         * change feed, so refetch these items' records.
         */
        itemIds: z.array(ItemID).max(1000),
        truncated: z.boolean(),
      }),
    ),
    named(
      "ClientPresenceEvent",
      z.object({
        event: z.literal("client.presence"),
        at: Timestamp,
        clientId: ClientID,
        name: z.string().min(1).max(120),
        kind: ClientKind,
        /** The client has at least one open session. */
        connected: z.boolean(),
        /** Its open sessions now. */
        sessions: z.int().nonnegative(),
      }),
    ),
    named(
      "ClientPairingRequestedEvent",
      z.object({
        event: z.literal("client.pairingRequested"),
        at: Timestamp,
        /** The request as clients.list shows it in pending. */
        request: PairingRequest,
      }),
    ),
    named(
      "ClientPairingResolvedEvent",
      z.object({
        event: z.literal("client.pairingResolved"),
        at: Timestamp,
        requestId: PairingRequestID,
        outcome: PairingOutcome,
        /** The new client, when approved. */
        clientId: ClientID.optional(),
      }),
    ),
    named(
      "MoveChangedEvent",
      z.object({
        event: z.literal("move.changed"),
        at: Timestamp,
        moveId: MoveID,
        /** The move as it is now; absent once it was put away. */
        move: Move.optional(),
      }),
    ),
    named(
      "PlaceChangedEvent",
      z.object({
        event: z.literal("place.changed"),
        at: Timestamp,
        place: LibraryPlace,
        earlier: z.array(EarlierLibrary).optional(),
      }),
    ),
    named(
      "InboxArrivedEvent",
      z.object({
        event: z.literal("inbox.arrived"),
        at: Timestamp,
        /** The watched folder the batch came from (inbox.folders). */
        folderId: WatchedFolderID,
        /** The folder's name, as inbox.folders answers it. */
        name: z.string().min(1).max(255),
        /** phone: the batch came from the iPhone's folder. */
        kind: WatchedFolderKind,
        /** This batch's count: files added or found already in the library; refused files are not counted. */
        count: z.int().min(1),
        /** The items, up to 1000. */
        itemIds: z.array(ItemID).max(1000),
        /** Where they went when it was not the Inbox (contract 1.1.0; collections.saveHere). */
        collection: CollectionRef.optional(),
      }),
    ),
  ]),
  {
    description:
      "changes: the change feed moved. job.progress: background work advanced. agent.activity: an agent or a command-line tool ran a command. board.changed: a board or something on it changed (the interface only, never agents: it carries what is on the board); when truncated call boards.get; else apply it when previousRev is the rev you hold, ignore it when rev is not above it, and otherwise call boards.get. media.ready: derived media for items became available. analysis.ready: items' palette, picture text and labels were read, or a PDF's pages counted or their words read. client.presence: a client other than the app connected or disconnected (the interface only). client.pairingRequested and client.pairingResolved: a pairing request arrived or left pending (the interface only, never agents). inbox.arrived: a watched folder or the iPhone's folder finished a batch of arrivals (the interface only, never agents; no replay: what arrived while the window was closed is read from inbox.folders' added). move.changed: folders being brought in were counted further, came in further or changed state (the app and the command line only); without move it was put away. place.changed: the library opened, or its disk went or came (the interface only, never agents: it carries a path and a disk's name). Events are hints: a client must stay correct if it misses one.",
  },
);
