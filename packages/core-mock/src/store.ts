// The mock's in-memory library: tables of plain rows, a change feed, and an activity log whose
// entries keep before and after images so any activity can be undone (and the undo undone).
import type {
  ActivityID,
  BatchID,
  ChangeEntity,
  ClientID,
  CollectionID,
  ItemID,
  ItemKind,
  TagID,
  TagOrigin,
} from "@squurl/api/types";

export interface ItemRow {
  id: ItemID;
  kind: ItemKind;
  title?: string;
  note?: string;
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
  /** What duplicate detection compares: a hash of the bytes, the URL or the note text. */
  contentKey: string;
  rev: number;
}

export interface CollectionRow {
  id: CollectionID;
  name: string;
  parentId?: CollectionID;
  position: number;
  color?: string;
  coverItemId?: ItemID;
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
  /** The item's rev right after the last upsert; a different rev means it was edited here since. */
  syncedRev: number;
  rev: number;
}

export interface Rows {
  item: ItemRow;
  collection: CollectionRow;
  collection_item: MembershipRow;
  tag: TagRow;
  item_tag: ItemTagRow;
  external_ref: ExternalRefRow;
}
export type Entity = keyof Rows & ChangeEntity;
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
  clientName: string;
  command: string;
  summary?: string;
  at: number;
  ops: RowOp[];
  undoes?: ActivityID;
  undoneBy?: ActivityID;
}

/** Thrown inside a transaction to roll it back and answer with an error. */
export class MockError extends Error {
  readonly code: import("@squurl/api/types").ErrorCode;
  readonly details: Record<string, string | number | boolean | null> | undefined;
  constructor(
    code: MockError["code"],
    message: string,
    details?: Record<string, string | number | boolean | null>,
  ) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

const sameRow = (a: AnyRow | undefined, b: AnyRow | undefined): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export class Tables {
  readonly item = new Map<string, ItemRow>();
  readonly collection = new Map<string, CollectionRow>();
  readonly collection_item = new Map<string, MembershipRow>();
  readonly tag = new Map<string, TagRow>();
  readonly item_tag = new Map<string, ItemTagRow>();
  readonly external_ref = new Map<string, ExternalRefRow>();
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

/** Checks that undoing `activity` would only reverse its own effects. */
export function undoConflicts(tables: Tables, activity: ActivityRow): string[] {
  // A row written twice by one activity is compared with its last image.
  const last = new Map<string, RowOp>();
  for (const op of activity.ops) last.set(`${op.entity}\u0000${op.key}`, op);
  const out: string[] = [];
  for (const op of last.values()) {
    const current = (tables.table(op.entity) as Map<string, AnyRow>).get(op.key);
    if (!sameRow(current, op.after)) out.push(`${op.entity}/${op.key}`);
  }
  return out;
}

/** Applies the inverse of `activity` inside `tx`, newest row change first. */
export function applyInverse(tx: Tx, activity: ActivityRow): void {
  for (const op of [...activity.ops].reverse()) tx.restore(op.entity, op.key, op.before);
}
