// Deleting forever, emptying the trash and the thirty-day rules (README "Trash"), as the Swift
// store does them: the rows go through a Tx so the feed gets its delete markers, the deletion's
// own activity keeps no journal, and every earlier activity that changed a deleted row can no
// longer be undone.
import { ACTIVITY_KEEP_DAYS, TRASH_DAYS_BEFORE_DELETION } from "@squurl/api";
import type { ActivityID, ItemID } from "@squurl/api/types";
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
  for (const [k, r] of [...t.external_ref]) if (r.itemId === id) tx.delete("external_ref", k);
  for (const [k, c] of [...t.collection]) {
    if (c.coverItemId === id) {
      const { coverItemId: _gone, ...rest } = c;
      tx.put("collection", k, { ...rest, updatedAt: tx.now } as never);
    }
  }
  tx.delete("item", id);
  lib.analysis.forget(id);
}

/**
 * After a deletion's activity is recorded: it keeps no journal and cannot be undone; every
 * earlier activity that changed a deleted row is marked and emptied (its summary may name the
 * item), and the deleted rows' earlier feed entries leave the feed. Its own entries stay as the
 * markers.
 */
export function sealDeletion(lib: MockLibrary, activityId: ActivityID, deleted: number): void {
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
  const names = (a: (typeof t.activities)[number]) =>
    items.size > 0 &&
    (JSON.stringify(a.ops).match(/itm_[0-9A-Za-z]{26}/g) ?? []).some((id) => items.has(id));
  const first = Math.min(...activity.ops.map((op) => op.seq));
  activity.ops = [];
  activity.deleted = deleted;
  activity.cannotUndo = "deleted_forever";
  delete activity.summary;
  for (const a of t.activities) {
    if (a === activity || a.cannotUndo) continue;
    if (a.ops.some((op) => gone.has(`${op.entity}/${op.key}`)) || names(a)) {
      a.ops = [];
      a.cannotUndo = "needs_deleted_item";
      delete a.summary;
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
 * Removes activity older than ACTIVITY_KEEP_DAYS, any undo of a removed one, and the feed's
 * markers of removed deletions; returns the newest removed marker's seq (0 if none).
 */
export function pruneActivity(lib: MockLibrary, now: number): number {
  const t = lib.tables;
  const cutoff = now - ACTIVITY_KEEP_DAYS * DAY_MS;
  const old = new Set(
    t.activities
      .filter((a) => a.cannotUndo === "deleted_forever" && a.at < cutoff)
      .map((a) => a.id),
  );
  let floor = 0;
  const feed = t.feed.filter((c) => {
    const marker = c.op === "delete" && old.has(c.activityId);
    if (marker) floor = Math.max(floor, c.seq);
    return !marker;
  });
  t.feed.splice(0, t.feed.length, ...feed);
  let kept = t.activities.filter((a) => a.at >= cutoff);
  for (;;) {
    const ids = new Set(kept.map((a) => a.id));
    const next = kept.filter((a) => !a.undoes || ids.has(a.undoes));
    if (next.length === kept.length) break;
    kept = next;
  }
  t.activities.splice(0, t.activities.length, ...kept);
  return floor;
}

/** The trash cutoff for a given time. */
export function trashCutoff(now: number): number {
  return now - TRASH_DAYS_BEFORE_DELETION * DAY_MS;
}

export type { Entity };
