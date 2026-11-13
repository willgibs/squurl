// The command table: one entry per Core API command. This is the only list generators read.
import type { z } from "zod";
import type { Scope } from "./primitives.ts";
import { CanvasApplyOpsParams, CanvasApplyOpsResult } from "./canvas.ts";
import { CollectionsAddItemsParams, CollectionsAddItemsResult } from "./collections.ts";
import {
  ItemsAddParams,
  ItemsAddResult,
  ItemsGetParams,
  ItemsGetResult,
  ItemsQueryParams,
  ItemsQueryResult,
  ItemsTrashParams,
  ItemsTrashResult,
} from "./items.ts";
import { SyncChangesParams, SyncChangesResult } from "./sync.ts";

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

function command<P extends z.ZodType, R extends z.ZodType>(def: CommandDef<P, R>): CommandDef<P, R> {
  return def;
}

export const commands = [
  command({
    name: "items.query",
    summary: "Run a filtered, sorted query and return compact layout rows plus a cursor.",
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
    summary: "Add items from URLs, files, inline data or text; idempotent by external reference.",
    params: ItemsAddParams,
    result: ItemsAddResult,
    scope: "add",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "items.trash",
    summary: "Move items to the trash. Undoable; nothing is deleted permanently.",
    params: ItemsTrashParams,
    result: ItemsTrashResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "collections.addItems",
    summary: "Add existing items to a collection.",
    params: CollectionsAddItemsParams,
    result: CollectionsAddItemsResult,
    scope: "organize",
    mutates: true,
    mcp: true,
  }),
  command({
    name: "sync.changes",
    summary: "Return changes since a cursor, optionally hiding the caller's own changes.",
    params: SyncChangesParams,
    result: SyncChangesResult,
    scope: "read",
    mutates: false,
    mcp: true,
  }),
  command({
    name: "canvas.applyOps",
    summary: "Apply a batch of canvas operations against a base revision.",
    params: CanvasApplyOpsParams,
    result: CanvasApplyOpsResult,
    scope: "canvas",
    mutates: true,
    mcp: true,
  }),
] as const;
