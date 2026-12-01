import { z } from "zod";
import { ClientID, ClientKind, LibraryID, Scope, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";
import { SyncCursor } from "./sync.ts";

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
    /** Items, in any state, whose picture is still waiting to be analysed on this Mac. */
    analysisPendingCount: z.int().nonnegative(),
    /** The newest position in the change feed; pass it to sync.changes to see only later changes. */
    latestCursor: SyncCursor,
    caller: CallerInfo,
  }),
);
