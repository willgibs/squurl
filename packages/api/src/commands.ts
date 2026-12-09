// The command table: one entry per Core API command. This is the only list generators read.
import type { z } from "zod";
import { AppInfoParams, AppInfoResult } from "./app.ts";
import {
  ClientResult,
  ClientsAnswerPairingParams,
  ClientsAnswerPairingResult,
  ClientsCreateParams,
  ClientsListParams,
  ClientsListResult,
  ClientsRemoveParams,
  ClientsRemoveResult,
  ClientsResetRegistryParams,
  ClientsResetRegistryResult,
  ClientsRevokeParams,
  ClientsSetAccessParams,
  ClientsSetAccessResult,
  ClientsSetPausedParams,
  ClientsSetupTextParams,
  ClientsSetupTextResult,
  ClientsUpdateParams,
} from "./clients.ts";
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
  CollectionsReorderParams,
  CollectionsReorderResult,
  CollectionsUpdateParams,
} from "./collections.ts";
import {
  ExtensionBrowsersParams,
  ExtensionBrowsersResult,
  ExtensionSetBrowserParams,
  ExtensionSetBrowserResult,
} from "./extension.ts";
import {
  HistoryListParams,
  HistoryListResult,
  HistoryUndoParams,
  HistoryUndoResult,
} from "./history.ts";
import {
  InboxDiscardResult,
  InboxEntryParams,
  InboxFailedParams,
  InboxFailedResult,
  InboxRetryResult,
} from "./inbox.ts";
import {
  ItemIDsParams,
  ItemsAddParams,
  ItemsAddResult,
  ItemsDeleteForeverResult,
  ItemsEmptyTrashParams,
  ItemsEmptyTrashResult,
  ItemsGetParams,
  ItemsGetResult,
  ItemsImageTextParams,
  ItemsImageTextResult,
  ItemsMatchesParams,
  ItemsMatchesResult,
  ItemsMediaParams,
  ItemsMediaResult,
  ItemsQueryParams,
  ItemsQueryResult,
  ItemsSimilarParams,
  ItemsSimilarResult,
  ItemsStateResult,
  ItemsUpdateParams,
  ItemsUpdateResult,
} from "./items.ts";
import {
  LibraryInfoParams,
  LibraryInfoResult,
  LibraryStorageParams,
  LibraryStorageResult,
} from "./library.ts";
import { TRASH_DAYS_BEFORE_DELETION } from "./limits.ts";
import type { CommandLayer, Scope } from "./primitives.ts";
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
  TagsUpdateParams,
  TagsUpdateResult,
} from "./tags.ts";

/**
 * Command namespaces. A command's noun must be one of these. `boards` (the canvas feature) is
 * reserved: no commands yet. `clients`, `inbox`, `app` and `extension` belong to the app-level
 * service, and so does `library.storage`.
 */
export const NAMESPACES = [
  "app",
  "library",
  "items",
  "collections",
  "tags",
  "boards",
  "history",
  "sync",
  "clients",
  "inbox",
  "extension",
] as const;

export interface CommandDef<P extends z.ZodType = z.ZodType, R extends z.ZodType = z.ZodType> {
  /** `noun.verb`, lowerCamel on each side of the dot. */
  name: string;
  summary: string;
  params: P;
  result: R;
  scope: z.infer<typeof Scope>;
  /**
   * Writes to the library (recorded in the activity log, undoable). Service commands change app
   * state, not the library, so they never mutate.
   */
  mutates: boolean;
  /** Reachable through the MCP shim (possibly folded into a task-shaped tool). */
  mcp: boolean;
  /** Which layer answers it; each layer routes exactly its own commands. */
  layer: z.infer<typeof CommandLayer>;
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
    layer: "core",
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
    layer: "core",
  }),
  command({
    name: "items.get",
    summary: "Fetch full records for up to 500 items.",
    params: ItemsGetParams,
    result: ItemsGetResult,
    scope: "read",
    mutates: false,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "items.media",
    summary:
      "Describe a media variant (thumbnail, large or original) for up to 50 items; host-side agent and cli sessions also get a local file path to read. Never available to the extension.",
    params: ItemsMediaParams,
    result: ItemsMediaResult,
    scope: "read",
    mutates: false,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "items.imageText",
    summary:
      "Get the text read from the pictures of up to 20 items (at most 20,000 characters each, cut at a line end) and the languages it was read in. Read on this Mac; lists apart items still pending, items with no text and ids that do not exist.",
    params: ItemsImageTextParams,
    result: ItemsImageTextResult,
    scope: "read",
    mutates: false,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "items.matches",
    summary:
      "Say, for up to 200 items, in which of their texts the words of a search match (title, note, author, file name, source, a link's own address, tag names, the text read in the picture, what the picture shows), with the place in the picture's text where a word matched. Lists apart ids that do not exist.",
    params: ItemsMatchesParams,
    result: ItemsMatchesResult,
    scope: "read",
    mutates: false,
    mcp: false,
    layer: "core",
  }),
  command({
    name: "items.similar",
    summary:
      "Find the items whose pictures look most like one item's picture (layout, color, subject), nearest first, with their distances. Compares pictures on this Mac, never words. The state says pending while pictures are still being read, and none when the item has no picture.",
    params: ItemsSimilarParams,
    result: ItemsSimilarResult,
    scope: "read",
    mutates: false,
    mcp: true,
    layer: "core",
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
    layer: "core",
  }),
  command({
    name: "items.update",
    summary: "Change an item's title, note, source or capture date.",
    params: ItemsUpdateParams,
    result: ItemsUpdateResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "items.trash",
    summary: `Move items to the trash. Undoable. Items left in the trash for ${TRASH_DAYS_BEFORE_DELETION} days are deleted forever by Squurl.`,
    params: ItemIDsParams,
    result: ItemsStateResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "items.restore",
    summary: "Bring items back from the trash.",
    params: ItemIDsParams,
    result: ItemsStateResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "items.deleteForever",
    summary:
      "Delete items in the trash forever: the record and its files. Ids not in the trash are left alone. Cannot be undone.",
    params: ItemIDsParams,
    result: ItemsDeleteForeverResult,
    scope: "destroy",
    mutates: true,
    mcp: false,
    layer: "core",
  }),
  command({
    name: "items.emptyTrash",
    summary: "Delete everything in the trash forever, in one activity. Cannot be undone.",
    params: ItemsEmptyTrashParams,
    result: ItemsEmptyTrashResult,
    scope: "destroy",
    mutates: true,
    mcp: false,
    layer: "core",
  }),
  command({
    name: "items.hide",
    summary: "Hide items from the library without trashing them.",
    params: ItemIDsParams,
    result: ItemsStateResult,
    scope: "organize",
    mutates: true,
    mcp: false,
    layer: "core",
  }),
  command({
    name: "items.unhide",
    summary: "Show hidden items in the library again.",
    params: ItemIDsParams,
    result: ItemsStateResult,
    scope: "organize",
    mutates: true,
    mcp: false,
    layer: "core",
  }),
  command({
    name: "collections.list",
    summary: "List every collection.",
    params: CollectionsListParams,
    result: CollectionsListResult,
    scope: "read",
    mutates: false,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "collections.create",
    summary: "Create a collection, optionally inside another (one level of nesting).",
    params: CollectionsCreateParams,
    result: CollectionResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "collections.update",
    summary: "Rename, move, recolour or reorder a collection.",
    params: CollectionsUpdateParams,
    result: CollectionResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "collections.delete",
    summary: "Delete a collection and the collections inside it. Items stay; undoable.",
    params: CollectionsDeleteParams,
    result: CollectionsDeleteResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "collections.addItems",
    summary: "Add existing items to a collection, appended in the given order.",
    params: CollectionsAddItemsParams,
    result: CollectionsAddItemsResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "collections.reorder",
    summary: "Put one level of collections in a new order, as one undo.",
    params: CollectionsReorderParams,
    result: CollectionsReorderResult,
    scope: "organize",
    mutates: true,
    mcp: false,
    layer: "core",
  }),
  command({
    name: "collections.removeItems",
    summary: "Take items out of a collection. The items stay in the library.",
    params: CollectionsRemoveItemsParams,
    result: CollectionsRemoveItemsResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "tags.list",
    summary: "List every tag with its item count.",
    params: TagsListParams,
    result: TagsListResult,
    scope: "read",
    mutates: false,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "tags.add",
    summary: "Tag items by tag name, creating the tag when it does not exist.",
    params: TagsAddParams,
    result: TagsAddResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "tags.remove",
    summary: "Remove a tag from items.",
    params: TagsRemoveParams,
    result: TagsRemoveResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "tags.rename",
    summary: "Rename a tag.",
    params: TagsRenameParams,
    result: TagsRenameResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "tags.update",
    summary: "Set or clear a tag's colour.",
    params: TagsUpdateParams,
    result: TagsUpdateResult,
    scope: "organize",
    mutates: true,
    mcp: false,
    layer: "core",
  }),
  command({
    name: "tags.delete",
    summary: "Delete a tag and remove it from every item. Undoable.",
    params: TagsDeleteParams,
    result: TagsDeleteResult,
    scope: "organize",
    mutates: true,
    mcp: true,
    layer: "core",
  }),
  command({
    name: "history.list",
    summary: "List recent activity, newest first, optionally for one batch or client.",
    params: HistoryListParams,
    result: HistoryListResult,
    scope: "read",
    mutates: false,
    mcp: true,
    layer: "core",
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
    layer: "core",
  }),
  command({
    name: "sync.changes",
    summary: "Return changes after a cursor, optionally leaving out the caller's own.",
    params: SyncChangesParams,
    result: SyncChangesResult,
    scope: "read",
    mutates: false,
    mcp: true,
    layer: "core",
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
    layer: "core",
  }),
  // The app-level service: settings scope, so the app only. Never in the activity log.
  command({
    name: "clients.list",
    summary:
      "List paired and revoked clients, pending pairing requests, declined labels and the agent access switches.",
    params: ClientsListParams,
    result: ClientsListResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "clients.create",
    summary: "Set up a client from Settings and write its credential file.",
    params: ClientsCreateParams,
    result: ClientResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "clients.update",
    summary: "Rename a client or change its scopes.",
    params: ClientsUpdateParams,
    result: ClientResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "clients.revoke",
    summary: "Revoke a client: delete its credential file and close its sessions.",
    params: ClientsRevokeParams,
    result: ClientResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "clients.answerPairing",
    summary: "Allow or decline a pending pairing request.",
    params: ClientsAnswerPairingParams,
    result: ClientsAnswerPairingResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "clients.setAccess",
    summary:
      "Turn agent access on or off, pause or resume agents and the CLI, or clear declined labels.",
    params: ClientsSetAccessParams,
    result: ClientsSetAccessResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "clients.setPaused",
    summary: "Pause or resume one client.",
    params: ClientsSetPausedParams,
    result: ClientResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "clients.remove",
    summary: "Delete a revoked client's record.",
    params: ClientsRemoveParams,
    result: ClientsRemoveResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "clients.resetRegistry",
    summary: "Start a new, empty client registry; every client must pair again.",
    params: ClientsResetRegistryParams,
    result: ClientsResetRegistryResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "clients.setupText",
    summary: "The text Copy setup copies for an agent app, with the helper's path filled in.",
    params: ClientsSetupTextParams,
    result: ClientsSetupTextResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "inbox.failed",
    summary: "List Inbox entries that could not be imported.",
    params: InboxFailedParams,
    result: InboxFailedResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "inbox.retry",
    summary: "Queue a failed Inbox entry for import again.",
    params: InboxEntryParams,
    result: InboxRetryResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "inbox.discard",
    summary: "Delete a failed Inbox entry and its payload.",
    params: InboxEntryParams,
    result: InboxDiscardResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "app.info",
    summary: "The app's version, build and whether it runs from a temporary place.",
    params: AppInfoParams,
    result: AppInfoResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "library.storage",
    summary: "Where the library is, written with ~, and how large it is once measured.",
    params: LibraryStorageParams,
    result: LibraryStorageResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "extension.browsers",
    summary:
      "The browsers on this Mac, whether the extension is on in each, and when each was last used.",
    params: ExtensionBrowsersParams,
    result: ExtensionBrowsersResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
  }),
  command({
    name: "extension.setBrowser",
    summary: "Turns the extension on or off in one browser.",
    params: ExtensionSetBrowserParams,
    result: ExtensionSetBrowserResult,
    scope: "settings",
    mutates: false,
    mcp: false,
    layer: "service",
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
  if (c.layer === "service" && (c.mutates || c.mcp || c.scope !== "settings")) {
    throw new Error(`${c.name}: service commands are settings-scoped, never mutate and skip MCP`);
  }
}
