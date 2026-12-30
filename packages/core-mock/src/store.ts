// The mock's in-memory library: tables of plain rows, a change feed, and an activity log whose
// entries keep before and after images so any activity can be undone (and the undo undone).
import type {
  ActivityID,
  ActivityTouched,
  BatchID,
  ChangeEntity,
  ClientID,
  ClientKind,
  ClientStamp,
  CollectionID,
  ItemID,
  ItemKind,
  ItemSort,
  SearchCondition,
  SearchID,
  TagID,
  TagOrigin,
} from "@squurl/api/types";
import { type BoardNodeRow, type BoardRow, isRelease, isUpkeep, linkGone } from "./board-rows.ts";
import type { DescriptionRow } from "./descriptions.ts";
import type { DetailRow } from "./details.ts";
import type { Ingest } from "./media.ts";

export interface ItemRow {
  id: ItemID;
  kind: ItemKind;
  title?: string;
  note?: string;
  /** The address a link item is (kinds url and post); never edited. */
  url?: string;
  sourceUrl?: string;
  sourceTitle?: string;
  author?: string;
  fileName?: string;
  mime?: string;
  byteSize?: number;
  width: number;
  height: number;
  duration?: number;
  color?: number;
  capturedAt?: number;
  addedAt: number;
  updatedAt: number;
  viewCount: number;
  hiddenAt?: number;
  trashedAt?: number;
  /** Who moved it to the trash; set and cleared with trashedAt. */
  trashedBy?: ClientStamp;
  /** What duplicate detection compares: a hash of the bytes, the URL or the note text. */
  contentKey: string;
  /** Set when ingest made no preview (see media.ts); derived, never on the wire. */
  ingest?: Ingest;
  /** Set while the original has left the library folder; derived, never on the wire. */
  originalGone?: boolean;
  rev: number;
}

export interface CollectionRow {
  id: CollectionID;
  name: string;
  parentId?: CollectionID;
  position: number;
  color?: string;
  coverItemId?: ItemID;
  hiddenAt?: number;
  createdAt: number;
  updatedAt: number;
  rev: number;
}

export interface MembershipRow {
  collectionId: CollectionID;
  itemId: ItemID;
  position: number;
  addedAt: number;
  rev: number;
}

/**
 * What two names of one tag have in common: they differ at most in case, in the width of their
 * letters, or in how an accent is encoded.
 */
export const tagKey = (name: string): string =>
  name
    .replace(/[\u3000\uff00-\uffef]/g, (letter) => letter.normalize("NFKC"))
    .toLowerCase()
    .normalize("NFC");

export interface TagRow {
  id: TagID;
  name: string;
  color?: string;
  createdAt: number;
  rev: number;
}

export interface ItemTagRow {
  itemId: ItemID;
  tagId: TagID;
  origin: TagOrigin;
  confidence?: number;
  addedAt: number;
  rev: number;
}

export interface ExternalRefRow {
  system: string;
  externalId: string;
  itemId: ItemID;
  url?: string;
  /** Who linked it last. */
  clientId: ClientID;
  /** The item's rev right after the last upsert; a different rev means it was edited here since,
   * and none that the item was there before the record. */
  syncedRev: number | null;
  rev: number;
}

export interface SearchRow {
  id: SearchID;
  name: string;
  words?: string;
  /** As they were kept: an id with the name it had then. */
  conditions: SearchCondition[];
  sort?: ItemSort;
  position: number;
  createdAt: number;
  updatedAt: number;
  rev: number;
}

/** Something set for the whole library, by its name. */
export interface SettingRow {
  /** `saves.collection`: the collection that new saves go to, also once it is gone. */
  collectionId?: CollectionID;
  rev: number;
}

export interface Rows {
  item: ItemRow;
  collection: CollectionRow;
  collection_item: MembershipRow;
  tag: TagRow;
  item_tag: ItemTagRow;
  item_detail: DetailRow;
  item_description: DescriptionRow;
  external_ref: ExternalRefRow;
  board: BoardRow;
  board_node: BoardNodeRow;
  search: SearchRow;
  setting: SettingRow;
}
/** `setting` is a table of the library's that the feed never names (contract 1.1.0). */
export type Entity = keyof Rows & (ChangeEntity | "setting");
type AnyRow = Rows[Entity];

export interface RowOp {
  /** The feed position this write took. */
  seq: number;
  entity: Entity;
  key: string;
  before: AnyRow | undefined;
  after: AnyRow | undefined;
}

export interface FeedRow {
  seq: number;
  entity: Entity;
  key: string;
  op: "upsert" | "delete";
  clientId: ClientID;
  activityId: ActivityID;
  at: number;
}

export interface ActivityRow {
  id: ActivityID;
  batchId: BatchID;
  clientId: ClientID;
  /** The client's name and kind when the activity was written. */
  clientName: string;
  clientKind: ClientKind;
  command: string;
  summary?: string;
  /** What a change touched; absent on a read. */
  touched?: ActivityTouched;
  /** Set on a read (README, "Reads"): how many calls were merged and how many items returned. */
  read?: { calls: number; items: number };
  at: number;
  ops: RowOp[];
  undoes?: ActivityID;
  /** On an undo: the command and sentence of what it reversed, copied when it was recorded. */
  undoesCommand?: string;
  undoesSummary?: string;
  undoneBy?: ActivityID;
  /** How many items it deleted forever. */
  deleted?: number;
  /** How many boards it deleted forever. */
  deletedBoards?: number;
  /** Why history.undo refuses it; its journal (`ops`) is empty then. */
  cannotUndo?: "deleted_forever" | "needs_deleted_item" | "needs_deleted_board" | "bring_in_again";
}

/** Thrown inside a transaction to roll it back and answer with an error. */
export class MockError extends Error {
  readonly code: import("@squurl/api/types").ErrorCode;
  readonly details: Record<string, import("@squurl/api/types").JsonValue> | undefined;
  readonly issues: { path: string; message: string }[] | undefined;
  constructor(
    code: MockError["code"],
    message: string,
    details?: Record<string, import("@squurl/api/types").JsonValue>,
    issues?: { path: string; message: string }[],
  ) {
    super(message);
    this.code = code;
    this.details = details;
    this.issues = issues;
  }
}

/** A value written the same whatever order its keys were set in. */
const written = (v: unknown): string =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );
const sameRow = (a: AnyRow | undefined, b: AnyRow | undefined): boolean =>
  written(a) === written(b);

/**
 * A table of what hangs off items (their tags, memberships and details) indexed by both ends. Every write goes through
 * `set`, `delete` or `clear` (transactions, rollback, undo, fixtures), so the indexes cannot drift.
 * `visited` counts link rows read through `forItem` and `forOwner`, so tests can check how much
 * work a command does without timing it.
 */
export class LinkMap<R extends { itemId: string }> extends Map<string, R> {
  private readonly byItem = new Map<string, Map<string, R>>();
  private readonly byOwner = new Map<string, Map<string, R>>();
  visited = 0;
  private readonly ownerOf: (row: R) => string;

  constructor(ownerOf: (row: R) => string) {
    super();
    this.ownerOf = ownerOf;
  }

  override set(key: string, row: R): this {
    const old = super.get(key);
    // A rewrite of the same link keeps its place in the buckets, as Map.set keeps it in the map.
    if (old && (old.itemId !== row.itemId || this.ownerOf(old) !== this.ownerOf(row))) {
      this.unindex(key);
    }
    super.set(key, row);
    LinkMap.add(this.byItem, row.itemId, key, row);
    LinkMap.add(this.byOwner, this.ownerOf(row), key, row);
    return this;
  }

  override delete(key: string): boolean {
    this.unindex(key);
    return super.delete(key);
  }

  override clear(): void {
    this.byItem.clear();
    this.byOwner.clear();
    super.clear();
  }

  /** The item's links. */
  forItem(itemId: string): R[] {
    const rows = [...(this.byItem.get(itemId)?.values() ?? [])];
    this.visited += rows.length;
    return rows;
  }

  /** The links of one tag or collection, with their keys. */
  forOwner(ownerId: string): [string, R][] {
    const rows = [...(this.byOwner.get(ownerId)?.entries() ?? [])];
    this.visited += rows.length;
    return rows;
  }

  /** How many links the item has, without reading them. */
  countForItem(itemId: string): number {
    return this.byItem.get(itemId)?.size ?? 0;
  }

  private unindex(key: string): void {
    const old = super.get(key);
    if (!old) return;
    LinkMap.remove(this.byItem, old.itemId, key);
    LinkMap.remove(this.byOwner, this.ownerOf(old), key);
  }

  private static add<R>(index: Map<string, Map<string, R>>, id: string, key: string, row: R) {
    let bucket = index.get(id);
    if (!bucket) {
      bucket = new Map();
      index.set(id, bucket);
    }
    bucket.set(key, row);
  }

  private static remove<R>(index: Map<string, Map<string, R>>, id: string, key: string) {
    const bucket = index.get(id);
    if (!bucket) return;
    bucket.delete(key);
    if (bucket.size === 0) index.delete(id);
  }
}

export class Tables {
  readonly item = new Map<string, ItemRow>();
  readonly collection = new Map<string, CollectionRow>();
  readonly collection_item = new LinkMap<MembershipRow>((m) => m.collectionId);
  readonly tag = new Map<string, TagRow>();
  readonly item_tag = new LinkMap<ItemTagRow>((t) => t.tagId);
  readonly item_detail = new LinkMap<DetailRow>((d) => d.itemId);
  readonly item_description = new LinkMap<DescriptionRow>((d) => d.itemId);
  readonly external_ref = new Map<string, ExternalRefRow>();
  readonly board = new Map<string, BoardRow>();
  readonly board_node = new Map<string, BoardNodeRow>();
  readonly search = new Map<string, SearchRow>();
  readonly setting = new Map<string, SettingRow>();
  readonly feed: FeedRow[] = [];
  readonly activities: ActivityRow[] = [];
  seq = 0;

  table<E extends Entity>(entity: E): Map<string, Rows[E]> {
    return this[entity] as unknown as Map<string, Rows[E]>;
  }
}

/** One mutation: rows written through it are stamped, fed and recorded for undo. */
export class Tx {
  readonly ops: RowOp[] = [];
  private readonly tables: Tables;
  readonly now: number;

  constructor(tables: Tables, now: number) {
    this.tables = tables;
    this.now = now;
  }

  get<E extends Entity>(entity: E, key: string): Rows[E] | undefined {
    return this.tables.table(entity).get(key);
  }

  /** Inserts or replaces a row; its rev becomes the next feed position. */
  put<E extends Entity>(entity: E, key: string, row: Rows[E]): Rows[E] {
    const table = this.tables.table(entity);
    const before = table.get(key);
    const after = { ...row, rev: this.tables.seq + 1 } as Rows[E];
    const { rev: _a, ...b } = (before ?? {}) as AnyRow;
    const { rev: _b, ...a } = after as AnyRow;
    if (before && sameRow(b as AnyRow, a as AnyRow)) return before;
    this.tables.seq++;
    table.set(key, after);
    this.ops.push({ seq: this.tables.seq, entity, key, before, after });
    return after;
  }

  delete(entity: Entity, key: string): void {
    const table = this.tables.table(entity);
    const before = table.get(key);
    if (!before) return;
    this.tables.seq++;
    table.delete(key);
    this.ops.push({ seq: this.tables.seq, entity, key, before, after: undefined });
  }

  /** Puts back a row image exactly (used by undo); it still gets a new rev. */
  restore(entity: Entity, key: string, row: AnyRow | undefined): void {
    if (row) this.put(entity, key, row as never);
    else this.delete(entity, key);
  }

  /**
   * Forgets the writes to rows that ended as they began, so that a command counts by what is
   * different once all of it is done (boards: a thing moved and moved back, or added and removed).
   */
  dropUnchanged(entity: Entity, from = 0): void {
    const began = new Map<string, AnyRow | undefined>();
    for (const op of this.ops.slice(from)) {
      if (op.entity === entity && !began.has(op.key)) began.set(op.key, op.before);
    }
    const table = this.tables.table(entity) as Map<string, AnyRow>;
    for (const [key, before] of began) {
      const now = table.get(key);
      const bare = (row: AnyRow | undefined) => row && ({ ...row, rev: 0 } as AnyRow);
      if (!sameRow(bare(before), bare(now))) began.delete(key);
      else if (before) table.set(key, before);
      else table.delete(key);
    }
    const kept = this.ops.filter((op, i) => i < from || op.entity !== entity || !began.has(op.key));
    this.ops.splice(0, this.ops.length, ...kept);
  }

  /** Takes back the writes from the `from`th on, as if they had not been made. */
  discard(from: number): void {
    for (const op of this.ops.splice(from).reverse()) {
      const table = this.tables.table(op.entity) as Map<string, AnyRow>;
      if (op.before) table.set(op.key, op.before);
      else table.delete(op.key);
    }
  }

  rollback(): void {
    for (const op of [...this.ops].reverse()) {
      const table = this.tables.table(op.entity) as Map<string, AnyRow>;
      if (op.before) table.set(op.key, op.before);
      else table.delete(op.key);
    }
    this.tables.seq -= this.ops.length;
    this.ops.length = 0;
  }
}

/** Bookkeeping fields: never a reason to refuse an undo (as the store's volatile columns). */
const VOLATILE = new Set(["rev", "updatedAt", "stamp"]);

/**
 * Where a thing is kept, which is no edit of it: an add is undone also when what it added was put
 * in the Trash or hidden since. A redo of an add brings a thing back where it was, and says so.
 */
const PLACED = new Set(["trashedAt", "trashedBy", "hiddenAt"]);

const same = (a: unknown, b: unknown): boolean => written(a) === written(b);

/** What one activity did to each row: its first `before` and last `after`, newest row last. */
function netEffects(activity: ActivityRow): RowOp[] {
  const net = new Map<string, RowOp>();
  for (const op of activity.ops) {
    const id = `${op.entity}\u0000${op.key}`;
    const first = net.get(id);
    net.delete(id); // re-inserted below, so the map stays ordered by each row's last write
    net.set(id, { ...op, before: first ? first.before : op.before });
  }
  return [...net.values()];
}

/** Fields an update changed (rev aside). */
export function changedFields(before: AnyRow, after: AnyRow): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => k !== "rev" && !same((before as never)[k], (after as never)[k]));
}

/** When a row was put in the Trash, for the two kinds of row that go there. */
const inTrashSince = (row: AnyRow | undefined): number | undefined =>
  (row as { trashedAt?: number } | undefined)?.trashedAt;

/**
 * When a row was trashed by command, from the date that a write before the `before`th gave it. An
 * undo that puts something back in the Trash gives it a new date (`applyInverse`), and stands for
 * the date that the activity it undid had found: followed to the end, each leads to the command.
 */
function trashing(tables: Tables, row: RowOp, date: number, before: number): number {
  const wrote = (o: RowOp) => o.entity === row.entity && o.key === row.key;
  const undo = tables.activities.findLast(
    (a) =>
      a.undoes &&
      a.at === date &&
      a.ops.some((o) => wrote(o) && o.seq < before && inTrashSince(o.after) === date),
  );
  const undid = undo && tables.activities.find((a) => a.id === undo.undoes);
  const undone = undid && netEffects(undid).find(wrote);
  const was = inTrashSince(undone?.before);
  return undone && was !== undefined ? trashing(tables, row, was, undone.seq) : date;
}

/**
 * Checks that undoing `activity` would only reverse its own effects, field by field like the
 * store: a later write to other fields of the same row (trashing an item whose title the activity
 * edited, or the rev a redo stamps) does not block it.
 */
export function undoConflicts(tables: Tables, activity: ActivityRow): string[] {
  const out: string[] = [];
  for (const op of netEffects(activity)) {
    const current = (tables.table(op.entity) as Map<string, AnyRow>).get(op.key);
    const where = `${op.entity}/${op.key}`;
    if (!op.after) {
      if (current) out.push(where); // deleted by the activity, back since
      continue;
    }
    if (!current) {
      // Filling an emptied place, or marking a board changed, passes over what has gone since.
      if (!isUpkeep(op, activity)) out.push(where);
      continue;
    }
    const fields = op.before
      ? changedFields(op.before, op.after)
      : [...new Set([...Object.keys(op.after), ...Object.keys(current)])];
    const added = !op.before && !activity.undoes;
    const moved = fields.some(
      (k) =>
        !VOLATILE.has(k) &&
        !(added && PLACED.has(k) && (op.after as never)[k] === undefined) &&
        !same((current as never)[k], (op.after as never)[k]) &&
        !linkGone(tables, op, activity, current, k) &&
        !(k === "trashedAt" && onlyRenewed(tables, op, current)),
    );
    if (moved) out.push(where);
  }
  return out;
}

/**
 * Whether a row is in the Trash as `op` left it, but for a date that undos have given it since:
 * something restored and trashed anew is not.
 */
function onlyRenewed(tables: Tables, op: RowOp, current: AnyRow): boolean {
  const [now, then] = [inTrashSince(current), inTrashSince(op.after)];
  if (now === undefined || then === undefined) return false;
  const last = Number.POSITIVE_INFINITY;
  return trashing(tables, op, now, last) === trashing(tables, op, then, op.seq + 1);
}

/**
 * What keeps a row that `ops` put back from standing: it shares with a newer one what no two may
 * have the same, or the item it hangs on is gone.
 */
export function clash(tables: Tables, ops: RowOp[]): string | undefined {
  for (const { entity, key } of ops) {
    if (
      entity === "item_detail" ||
      entity === "item_description" ||
      entity === "item_tag" ||
      entity === "collection_item"
    ) {
      const hung = tables[entity].get(key);
      if (hung && !tables.item.has(hung.itemId)) return `the item of ${entity} ${key} is gone`;
    }
    const tag = entity === "tag" ? tables.tag.get(key as TagID) : undefined;
    if (tag) {
      const name = tagKey(tag.name);
      for (const other of tables.tag.values()) {
        if (other.id !== tag.id && tagKey(other.name) === name) {
          return "another tag has that name now";
        }
      }
    }
    const item = entity === "item" ? tables.item.get(key as ItemID) : undefined;
    if (item) {
      for (const other of tables.item.values()) {
        if (other.id !== item.id && other.contentKey === item.contentKey) {
          return "the same thing was added again";
        }
      }
    }
  }
  return undefined;
}

/**
 * Applies the inverse of `activity` inside `tx`, newest row change first, field by field. What it
 * puts back in the Trash starts its thirty days there again.
 */
export function applyInverse(tx: Tx, activity: ActivityRow): void {
  for (const op of netEffects(activity).reverse()) {
    if (!op.before || !op.after) {
      tx.restore(op.entity, op.key, op.before);
      continue;
    }
    const current = tx.get(op.entity, op.key);
    if (!current) continue;
    const next = { ...current } as Record<string, unknown>;
    for (const k of changedFields(op.before, op.after)) {
      // Put in another frame since the one it was in went: it stays there.
      if (k === "frameId" && isRelease(op, activity) && next.frameId !== undefined) continue;
      const v = (op.before as unknown as Record<string, unknown>)[k];
      if (v === undefined) delete next[k];
      else next[k] = k === "trashedAt" && next[k] === undefined ? tx.now : v;
    }
    tx.put(op.entity, op.key, next as never);
  }
}
