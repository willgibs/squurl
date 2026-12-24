import { z } from "zod";
import { ItemFilter, RGB24 } from "./items.ts";
import { LIBRARY_COLORS_MAX } from "./limits.ts";
import { ClientID, ClientKind, LibraryID, Scope, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";
import { SyncCursor } from "./sync.ts";

export { LIBRARY_COLORS_MAX } from "./limits.ts";

export const LibraryInfoParams = named("LibraryInfoParams", z.object({}));

export const CallerInfo = named(
  "CallerInfo",
  z.object({
    id: ClientID,
    name: z.string().min(1).max(120),
    kind: ClientKind,
    scopes: z.array(Scope),
  }),
  { description: "The client making the request, as the core sees it." },
);

/**
 * Why the copies fail. no_room: the disk has not enough room for one. no_access: the folder they
 * go to cannot be written to. failed: any other reason.
 */
export const BackupFailureReason = named(
  "BackupFailureReason",
  z.enum(["no_room", "no_access", "failed"]),
);

export const BackupFailure = named(
  "BackupFailure",
  z.object({
    /** When the first of the copies that failed did: the same for as long as none works. */
    since: Timestamp,
    /** Why the latest one did. */
    reason: BackupFailureReason,
    /** With no_room: how much has to be free for one. */
    bytesNeeded: z.int().nonnegative().optional(),
  }),
);

export const BackupState = named(
  "BackupState",
  z.object({
    /** When the newest daily copy was made; absent when there is none. */
    lastAt: Timestamp.optional(),
    /**
     * Present once copies have failed for three days with none that worked, and until one does.
     * Days on which none was tried (the Mac was off) do not count.
     */
    failing: BackupFailure.optional(),
  }),
  { description: "How the daily copy of the library's database is doing." },
);

export const LibraryInfoResult = named(
  "LibraryInfoResult",
  z.object({
    id: LibraryID,
    name: z.string().min(1).max(200),
    createdAt: Timestamp,
    /** The contract version the core implements, such as "0.1.0". */
    apiVersion: z.string().max(32),
    /** Items not hidden and not trashed. */
    itemCount: z.int().nonnegative(),
    hiddenCount: z.int().nonnegative(),
    trashCount: z.int().nonnegative(),
    collectionCount: z.int().nonnegative(),
    tagCount: z.int().nonnegative(),
    /** Items, in any state, whose picture is still waiting to be analyzed on this Mac. */
    analysisPendingCount: z.int().nonnegative(),
    /** The newest position in the change feed; pass it to sync.changes to see only later changes. */
    latestCursor: SyncCursor,
    caller: CallerInfo,
    /** How the daily copies of the database are doing (contract 1.1.0). Only the app is told. */
    backup: BackupState.optional(),
  }),
);

export const LibraryStorageParams = named("LibraryStorageParams", z.object({}));

export const LibraryStorageResult = named(
  "LibraryStorageResult",
  z.object({
    /** The library folder's path, with the person's home folder written as `~`. */
    displayPath: z.string().min(1).max(1024),
    /**
     * Bytes in everything in the library folder: originals, previews and the database. Absent
     * until it has been measured; measured off the request path, again when the newest
     * measurement is older than 60 seconds.
     */
    bytes: z.int().nonnegative().optional(),
  }),
);

// library.colors -----------------------------------------------------------

export const LibraryColorsParams = named(
  "LibraryColorsParams",
  z.object({
    /**
     * The colors of these items' pictures together, such as a collection's, in place of the
     * library's (contract 1.1.0).
     */
    filter: ItemFilter.optional(),
  }),
);

export const LibraryColor = named(
  "LibraryColor",
  z.object({
    color: RGB24,
    /** Pictures with a main color of this kind. A query by this color may find a few more or fewer. */
    items: z.int().min(1),
  }),
);

export const LibraryColorsResult = named(
  "LibraryColorsResult",
  z.object({
    colors: z.array(LibraryColor).max(LIBRARY_COLORS_MAX),
  }),
);
