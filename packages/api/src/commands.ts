// The command table: one entry per Core API command. This is the only list generators read.
import type { z } from "zod";
import {
  CollectionResult,
  CollectionsAddItemsParams,
  CollectionsAddItemsResult,
  CollectionsCreateParams,
  CollectionsDeleteParams,
  CollectionsDeleteResult,
  CollectionsListParams,
  CollectionsListResult,
  CollectionsRemoveItemsParams,
  CollectionsRemoveItemsResult,
  CollectionsUpdateParams,
} from "./collections.ts";
import {
  HistoryListParams,
  HistoryListResult,
  HistoryUndoParams,
  HistoryUndoResult,
} from "./history.ts";
import {
  ItemIDsParams,
  ItemsAddParams,
  ItemsAddResult,
  ItemsGetParams,
  ItemsGetResult,
  ItemsQueryParams,
  ItemsQueryResult,
  ItemsStateResult,
  ItemsUpdateParams,
  ItemsUpdateResult,
} from "./items.ts";
import { LibraryInfoParams, LibraryInfoResult } from "./library.ts";
import type { Scope } from "./primitives.ts";
import {
  SyncChangesParams,
  SyncChangesResult,
  SyncUpsertParams,
  SyncUpsertResult,
} from "./sync.ts";
import {
  TagsAddParams,
  TagsAddResult,
  TagsDeleteParams,
  TagsDeleteResult,
  TagsListParams,
  TagsListResult,
  TagsRemoveParams,
  TagsRemoveResult,
  TagsRenameParams,
  TagsRenameResult,
} from "./tags.ts";

/**
 * Command namespaces. A command's noun must be one of these. `boards` (the canvas feature) and
 * `clients` (pairing) are reserved: no commands yet.
 */
export const NAMESPACES = [
  "library",
  "items",
  "collections",
  "tags",
  "boards",
  "history",
  "sync",
  "clients",
] as const;

export interface CommandDef<P extends z.ZodType = z.ZodType, R extends z.ZodType = z.ZodType> {
  /** `noun.verb`, lowerCamel on each side of the dot. */
  name: string;
  summary: string;
  params: P;
  result: R;
  scope: z.infer<typeof Scope>;
  /** Writes to the library (recorded in the activity log, undoable). */
  mutates: boolean;
  /** Reachable through the MCP shim (possibly folded into a task-shaped tool). */
  mcp: boolean;
}

function command<const N extends string, P extends z.ZodType, R extends z.ZodType>(
  def: CommandDef<P, R> & { name: N },
): CommandDef<P, R> & { name: N } {
  return def;
}

export const commands = [
  command({
    name: "library.info",
    summary: "Describe the open library, its counts, the change-feed position and the caller.",
    params: LibraryInfoParams,
    result: LibraryInfoResult,
    scope: "read",
    mutates: false,
    mcp: true,
  }),
  command({
    name: "items.query",
    summary:
      "Run a filtered, sorted query: the total, the first page of [id, width, height, color] rows and a cursor for the next page.",
    params: ItemsQueryParams,
    result: ItemsQueryResult,
    scope: "read",
    mutates: false,
    mcp: true,
  }),
  command({
    name: "items.get",
    summary: "Fetch full records for up to 500 items.",
    params: ItemsGetParams,
    result: ItemsGetResult,
    scope: "read",
    mutates: false,
    mcp: true,
  }),
  command({
    name: "items.add",
    summary:
      "Add items from files, URLs, inline data or notes. An exact duplicate reports the existing item.",
    params: ItemsAddParams,
    result: ItemsAddResult,
    scope: "add",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "items.update",
    summary: "Change an item's title, note, source or capture date.",
    params: ItemsUpdateParams,
    result: ItemsUpdateResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "items.trash",
    summary: "Move items to the trash. Undoable; nothing is deleted permanently.",
    params: ItemIDsParams,
    result: ItemsStateResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "items.restore",
    summary: "Bring items back from the trash.",
    params: ItemIDsParams,
    result: ItemsStateResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "items.hide",
    summary: "Hide items from the library without trashing them.",
    params: ItemIDsParams,
    result: ItemsStateResult,
    scope: "organize",
    mutates: true,
    mcp: false,
  }),
  command({
    name: "items.unhide",
    summary: "Show hidden items in the library again.",
    params: ItemIDsParams,
    result: ItemsStateResult,
    scope: "organize",
    mutates: true,
    mcp: false,
  }),
  command({
    name: "collections.list",
    summary: "List every collection.",
    params: CollectionsListParams,
    result: CollectionsListResult,
    scope: "read",
    mutates: false,
    mcp: true,
  }),
  command({
    name: "collections.create",
    summary: "Create a collection, optionally inside another (one level of nesting).",
    params: CollectionsCreateParams,
    result: CollectionResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "collections.update",
    summary: "Rename, move, recolour or reorder a collection.",
    params: CollectionsUpdateParams,
    result: CollectionResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "collections.delete",
    summary: "Delete a collection and the collections inside it. Items stay; undoable.",
    params: CollectionsDeleteParams,
    result: CollectionsDeleteResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "collections.addItems",
    summary: "Add existing items to a collection, appended in the given order.",
    params: CollectionsAddItemsParams,
    result: CollectionsAddItemsResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "collections.removeItems",
    summary: "Take items out of a collection. The items stay in the library.",
    params: CollectionsRemoveItemsParams,
    result: CollectionsRemoveItemsResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "tags.list",
    summary: "List every tag with its item count.",
    params: TagsListParams,
    result: TagsListResult,
    scope: "read",
    mutates: false,
    mcp: true,
  }),
  command({
    name: "tags.add",
    summary: "Tag items by tag name, creating the tag when it does not exist.",
    params: TagsAddParams,
    result: TagsAddResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "tags.remove",
    summary: "Remove a tag from items.",
    params: TagsRemoveParams,
    result: TagsRemoveResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "tags.rename",
    summary: "Rename a tag.",
    params: TagsRenameParams,
    result: TagsRenameResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "tags.delete",
    summary: "Delete a tag and remove it from every item. Undoable.",
    params: TagsDeleteParams,
    result: TagsDeleteResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "history.list",
    summary: "List recent activity, newest first, optionally for one batch or client.",
    params: HistoryListParams,
    result: HistoryListResult,
    scope: "read",
    mutates: false,
    mcp: true,
  }),
  command({
    name: "history.undo",
    summary:
      "Undo one activity or a whole batch of your own. Fails with CONFLICT if the records were edited since. Agents and the extension can undo only their own activities and cannot use force.",
    params: HistoryUndoParams,
    result: HistoryUndoResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "sync.changes",
    summary: "Return changes after a cursor, optionally leaving out the caller's own.",
    params: SyncChangesParams,
    result: SyncChangesResult,
    scope: "read",
    mutates: false,
    mcp: true,
  }),
  command({
    name: "sync.upsert",
    summary:
      "Create or update items by external reference; reports created, updated, unchanged or conflict per record. force (overwrite local edits) also needs the organize scope.",
    params: SyncUpsertParams,
    result: SyncUpsertResult,
    scope: "add",
    mutates: true,
    mcp: true,
  }),
] as const;

export type CommandEntry = (typeof commands)[number];

/** Zod schemas by command name, for runtime validation (the mock core, tests, dev clients). */
export const commandsByName: ReadonlyMap<string, CommandEntry> = new Map(
  commands.map((c) => [c.name, c]),
);

for (const c of commands) {
  const noun = c.name.split(".")[0];
  if (!(NAMESPACES as readonly string[]).includes(noun ?? "")) {
    throw new Error(`${c.name}: namespace ${noun} is not in NAMESPACES`);
  }
}
