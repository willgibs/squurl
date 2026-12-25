// Deleting forever, emptying the trash and the thirty-day rules (README "Trash"), as the Swift
// store does them: the rows go through a Tx so the feed gets its delete markers, the deletion's
// own activity keeps no journal, and every earlier activity that changed a deleted row can no
// longer be undone.
import { ACTIVITY_KEEP_DAYS, TRASH_DAYS_BEFORE_DELETION } from "@squurl/api";
import type { ActivityID, ItemID } from "@squurl/api/types";
import { emptyPlaces, isUpkeep, settleBoards } from "./board-rows.ts";
import { descriptionKey } from "./descriptions.ts";
import type { MockLibrary } from "./library.ts";
import type { Entity, Tx } from "./store.ts";

export const DAY_MS = 86_400_000;

/** Deletes an item and every row that hangs off it, inside `tx`. */
export function deleteItemRows(lib: MockLibrary, tx: Tx, id: ItemID): void {
  const t = lib.tables;
  for (const m of [...t.collection_item.forItem(id)]) {
    tx.delete("collection_item", `${m.collectionId}/${id}`);
  }
  for (const r of [...t.item_tag.forItem(id)]) tx.delete("item_tag", `${id}/${r.tagId}`);
  for (const d of t.item_detail.forItem(id)) tx.delete("item_detail", `${id}/${d.id}`);
  for (const d of t.item_description.forItem(id)) tx.delete("item_description", descriptionKey(d));
  for (const [k, r] of [...t.external_ref]) if (r.itemId === id) tx.delete("external_ref", k);
  for (const [k, c] of [...t.collection]) {
    if (c.coverItemId === id) {
      const { coverItemId: _gone, ...rest } = c;
      tx.put("collection", k, { ...rest, updatedAt: tx.now } as never);
    }
  }
  const from = tx.ops.length;
  emptyPlaces(lib, tx, id);
  settleBoards(tx, tx.ops.slice(from), false);
  tx.delete("item", id);
  lib.analysis.forget(id);
}

/**
 * After a deletion's activity is recorded: it keeps no journal (only its sentence) and cannot be
 * undone; every earlier activity that changed a deleted row is marked and emptied (an older
 * summary may name the item), and the deleted rows' earlier feed entries leave the feed. Its own entries stay as the
 * markers.
 */
export function sealDeletion(
  lib: MockLibrary,
  activityId: ActivityID,
  deleted: number,
  what: "items" | "boards" = "items",
): void {
  const t = lib.tables;
  const activity = t.activities.find((a) => a.id === activityId);
  if (!activity) return;
  const gone = new Set(
    activity.ops.filter((op) => !op.after).map((op) => `${op.entity}/${op.key}`),
  );
  // A tag or membership the item lost before the deletion is not among its rows, but the
  // activities that added and removed it still name the item.
  const items = new Set(
    activity.ops.filter((op) => op.entity === "item" && !op.after).map((op) => op.key),
  );
  // What an activity names: a row it made or removed, whole, and only the fields it changed of one
  // it updated, as the store's journal keeps them. So moving an item's place names no item.
  const journal = (a: (typeof t.activities)[number]) =>
    a.ops.map((op) => {
      if (!op.before || !op.after) return [op.key, op.before, op.after];
      const [b, c] = [op.before, op.after] as unknown as Record<string, unknown>[];
      const fields = Object.keys({ ...b, ...c }).filter(
        (k) => JSON.stringify(b?.[k]) !== JSON.stringify(c?.[k]),
      );
      return [op.key, fields.map((k) => [b?.[k], c?.[k]])];
    });
  const names = (a: (typeof t.activities)[number]) =>
    items.size > 0 &&
    (JSON.stringify(journal(a)).match(/itm_[0-9A-Za-z]{26}/g) ?? []).some((id) => items.has(id));
  const first = Math.min(...activity.ops.map((op) => op.seq));
  activity.ops = [];
  if (what === "boards") activity.deletedBoards = deleted;
  else activity.deleted = deleted;
  activity.cannotUndo = "deleted_forever";
  for (const a of t.activities) {
    if (a === activity || a.cannotUndo) continue;
    // Undoing or redoing an item's add only empties or fills places, so a board deleted forever
    // leaves that one as it was.
    const needs = a.ops.some(
      (op) => gone.has(`${op.entity}/${op.key}`) && !(what === "boards" && isUpkeep(op, a)),
    );
    if (needs || names(a)) {
      a.ops = [];
      a.cannotUndo = what === "boards" ? "needs_deleted_board" : "needs_deleted_item";
      delete a.summary;
      delete a.undoesSummary;
    }
  }
  const keep = t.feed.filter((c) => c.seq >= first || !gone.has(`${c.entity}/${c.key}`));
  t.feed.splice(0, t.feed.length, ...keep);
}

/** The ids `items.deleteForever` acts on, and those it leaves alone. */
export function sortIds(
  lib: MockLibrary,
  ids: ItemID[],
): { trashed: ItemID[]; notInTrash: ItemID[]; missing: ItemID[] } {
  const trashed: ItemID[] = [];
  const notInTrash: ItemID[] = [];
  const missing: ItemID[] = [];
  for (const id of new Set(ids)) {
    const row = lib.tables.item.get(id);
    if (!row) missing.push(id);
    else if (row.trashedAt === undefined) notInTrash.push(id);
    else trashed.push(id);
  }
  return { trashed, notInTrash, missing };
}

/** Items in the trash, oldest id first; with `before`, only those trashed at or before it. */
export function trashedIds(lib: MockLibrary, before?: number): ItemID[] {
  return [...lib.tables.item.values()]
    .filter((r) => r.trashedAt !== undefined && (before === undefined || r.trashedAt <= before))
    .map((r) => r.id)
    .sort();
}

/**
 * Removes activity older than ACTIVITY_KEEP_DAYS (and nothing younger), the feed's markers of
 * removed deletions, and what removed activities did on boards but for the last change of what is
 * still there; returns the newest removed entry's seq (0 if none).
 */
export function pruneActivity(lib: MockLibrary, now: number): number {
  const t = lib.tables;
  const cutoff = now - ACTIVITY_KEEP_DAYS * DAY_MS;
  const old = new Map(t.activities.filter((a) => a.at < cutoff).map((a) => [a.id, a]));
  let floor = 0;
  const feed = t.feed.filter((c) => {
    const activity = old.get(c.activityId);
    if (!activity) return true;
    const onBoard = c.entity === "board" || c.entity === "board_node";
    const goes = onBoard
      ? t.table(c.entity).get(c.key)?.rev !== c.seq
      : c.op === "delete" && activity.cannotUndo === "deleted_forever";
    if (goes) floor = Math.max(floor, c.seq);
    return !goes;
  });
  t.feed.splice(0, t.feed.length, ...feed);
  // Only what is itself older goes: a younger undo of a removed activity stays, its `undoes`
  // naming an activity no longer kept (undoing it is NOT_FOUND).
  const kept = t.activities.filter((a) => a.at >= cutoff);
  t.activities.splice(0, t.activities.length, ...kept);
  return floor;
}

/** The trash cutoff for a given time. */
export function trashCutoff(now: number): number {
  return now - TRASH_DAYS_BEFORE_DELETION * DAY_MS;
}

export type { Entity };
