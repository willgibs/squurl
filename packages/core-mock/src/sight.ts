import type { CollectionID, ItemFilter, ItemID } from "@squurl/api/types";
import type { MockLibrary } from "./library.ts";
import { type ActivityRow, type CollectionRow, MockError, type RowOp } from "./store.ts";

/** Whose sight a request goes by: an agent's and a command line's is narrower than a person's. */
export type Seer = "person" | "agent";

/** An id of anything a hidden collection takes with it, standing alone in a value. */
const AN_ID = /^(?:itm|col|tag|sch|det|act|bat)_[0-9A-HJKMNP-TV-Z]{26}$/;

const GONE = Symbol("gone");

const BY_AGENT: ReadonlySet<string | undefined> = new Set(["agent", "cli"]);

/**
 * What hidden collections take out of sight, decided here for every command: the collections, those
 * inside them, and the items that no collection in sight holds.
 */
export class MockSight {
  /** Whose request is being answered. */
  seer: Seer = "person";
  #at = -1;
  #collections: ReadonlySet<string> = new Set();
  #items: ReadonlySet<string> = new Set();
  #tags: ReadonlySet<string> = new Set();
  /** What was deleted while it was out of sight: an agent hears nothing of its end. */
  readonly #gone = new Set<string>();
  /** The epoch of the agents' feed, once hiding or unhiding ended the cursors they held. */
  #epoch: { of: string; own: string } | undefined;
  /** Ids out of sight that the answer has all the same. */
  readonly #named = new Set<string>();
  readonly #lib: MockLibrary;

  constructor(lib: MockLibrary) {
    this.#lib = lib;
  }

  #look(): void {
    const { tables } = this.#lib;
    if (this.#at === tables.seq) return;
    this.#at = tables.seq;
    const own = [...tables.collection.values()].filter((c) => c.hiddenAt !== undefined);
    this.#items = this.#tags = this.#collections = new Set();
    if (own.length === 0) return;
    const collections = new Set<string>(own.map((c) => c.id));
    for (const c of tables.collection.values())
      if (c.parentId && collections.has(c.parentId)) collections.add(c.id);
    const items = new Set<string>();
    for (const id of collections)
      for (const [, { itemId }] of tables.collection_item.forOwner(id))
        if (tables.collection_item.forItem(itemId).every((m) => collections.has(m.collectionId)))
          items.add(itemId);
    const tags = new Set<string>();
    for (const id of items)
      for (const { tagId } of tables.item_tag.forItem(id as ItemID))
        if (tables.item_tag.forOwner(tagId).every(([, t]) => items.has(t.itemId))) tags.add(tagId);
    this.#collections = collections;
    this.#items = items;
    this.#tags = tags;
  }

  get #isAnyEver(): boolean {
    this.#look();
    return this.#collections.size > 0 || this.#gone.size > 0;
  }

  /** The feed's epoch as whoever asks knows it. */
  get epoch(): string {
    return this.epochOf(this.seer);
  }

  epochOf(seer: Seer): string {
    const { epoch } = this.#lib;
    return seer === "agent" && this.#epoch?.of === epoch ? this.#epoch.own : epoch;
  }

  /** What `body` deletes that is out of sight is noted, and an agent's cursors end when it hides. */
  watch<T>(ops: readonly RowOp[], body: () => T): T {
    this.#look();
    const [collections, items, tags] = [this.#collections, this.#items, this.#tags];
    const searches = new Set(
      [...this.#lib.tables.search.keys()].filter((id) => this.hidesSearch(id)),
    );
    const done = body();
    let hides = false;
    for (const { entity, key, before, after } of ops) {
      const isOut =
        collections.has(key) ||
        items.has(key) ||
        tags.has(key) ||
        searches.has(key) ||
        (entity === "item_detail" && items.has((before as { itemId?: string })?.itemId ?? ""));
      if (before && !after && isOut) this.#gone.add(key);
      if (entity !== "collection") continue;
      const was = (before as CollectionRow | undefined)?.hiddenAt;
      const is = (after as CollectionRow | undefined)?.hiddenAt;
      if (was !== is || (!after && isOut)) hides = true;
    }
    if (hides)
      this.#epoch = {
        of: this.#lib.epoch,
        own: this.#lib.makeId<string>("ep").slice(3, 15).toLowerCase(),
      };
    return done;
  }

  /** The answer has this id also when it is out of the caller's sight. */
  mayName(id: string): void {
    this.#named.add(id);
  }

  /** A collection that is hidden, or lies in one that is. */
  hidesCollection(id: string): boolean {
    this.#look();
    return this.#collections.has(id);
  }

  /** An item that only collections out of sight hold. */
  hidesItem(id: string): boolean {
    this.#look();
    return this.#items.has(id);
  }

  /** A tag that only items out of sight carry. */
  hidesTag(id: string): boolean {
    this.#look();
    return this.#tags.has(id);
  }

  /**
   * A tag on no item at all, unless an agent made it: it may have been on an item that was out of
   * sight, so an agent does not hear of it.
   */
  hidesEmptyTag(id: string): boolean {
    const { tables } = this.#lib;
    const tag = tables.tag.get(id as never);
    if (this.seer !== "agent" || !tag || tables.item_tag.forOwner(id).length > 0) return false;
    return !tables.activities.some(
      (a) => BY_AGENT.has(a.clientKind) && a.ops.some((op) => op.key === id && !op.before),
    );
  }

  /** The place an agent knows a row by among those of its level, from 1: a gap would tell. */
  place(row: CollectionRow): number {
    if (this.seer !== "agent" || this.hidesCollection(row.id)) return row.position;
    return this.#seen(row.parentId).findIndex((c) => c.id === row.id) + 1;
  }

  /** The stored position of what an agent calls `place` in a level. */
  position(place: number, parentId: CollectionID | undefined): number {
    const at = this.#seen(parentId).map((c) => c.position);
    const [first, last] = [at[0], at.at(-1)];
    if (this.seer !== "agent" || first === undefined || last === undefined) return place;
    if (place <= 1) return first + place - 1;
    if (place >= at.length) return last + place - at.length;
    const before = Math.floor(place);
    const [a, b] = [at[before - 1] as number, at[before] as number];
    return a + (place - before) * (b - a);
  }

  #seen(parentId: CollectionID | undefined): CollectionRow[] {
    return this.level(parentId).sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
  }

  /** Whether a query leaves the item out: a person finds it where they name the collection. */
  leavesOut(id: ItemID, filter: ItemFilter): boolean {
    if (!this.hidesItem(id)) return false;
    if (this.seer === "agent") return true;
    const scope = filter.scope ?? "library";
    if (scope !== "library" && scope !== "unsorted") return false;
    return !filter.collectionIds?.some((c) => this.hidesCollection(c));
  }

  /** The collections of one level that are named when it is put in order. */
  level(parentId: CollectionID | undefined): CollectionRow[] {
    const all = [...this.#lib.tables.collection.values()].filter((c) => c.parentId === parentId);
    if (parentId && this.hidesCollection(parentId)) return all;
    return all.filter((c) => !this.hidesCollection(c.id));
  }

  /**
   * What an agent hears of an activity: all of it, that it changed so many items while others were out
   * of sight, or nothing. Nothing when it changed a collection, a tag or a search out of sight, which its
   * sentence may name, or no item but such ones.
   */
  told(activity: ActivityRow): "all" | "nothing" | number {
    if (!this.#isAnyEver) return "all";
    const isDeletion = [activity.command, activity.undoesCommand].includes("collections.delete");
    const isByAgent = BY_AGENT.has(activity.clientKind);
    const items = new Set<string>();
    const named = new Set<string>();
    for (const { key, before, after } of activity.ops) {
      const row = { ...before, ...after } as Record<string, unknown>;
      for (const id of [...key.split("/"), row["collectionId"]]) {
        if (typeof id !== "string" || !AN_ID.test(id)) continue;
        (id.startsWith("itm_") ? items : named).add(id);
      }
    }
    const isUnseen = (id: string) =>
      id.startsWith("tag_") && isByAgent ? this.hidesTag(id) : this.#hides(id);
    if (isDeletion) {
      // One that was hidden and lay in the deleted one was moved out of it, or back.
      const all = [...named].filter((id) => id.startsWith("col_"));
      if (all.length > 0 && all.every(isUnseen)) return "nothing";
    } else if ([...named].some(isUnseen)) return "nothing";
    const seen = [...items].filter((id) => !this.#hides(id)).length;
    if (seen === items.size) return "all";
    return seen === 0 && !isDeletion ? "nothing" : seen;
  }

  hidesActivity(activity: ActivityRow): boolean {
    return this.told(activity) === "nothing";
  }

  /** Refuses an agent's undo of something of which a part is out of its sight. */
  checkUndo(activities: readonly ActivityRow[]): void {
    if (this.seer === "agent" && activities.some((a) => this.told(a) !== "all"))
      throw new MockError("CONFLICT", "this cannot be undone: something in it was changed since", {
        reason: "depends_on_later",
      });
  }

  /** A kept search that asks for something out of sight. */
  hidesSearch(id: string): boolean {
    const row = this.#lib.tables.search.get(id as never);
    return (
      row?.conditions.some(
        (c) =>
          (c.type === "collection" && this.hidesCollection(c.id)) ||
          (c.type === "tag" && this.hidesTag(c.id)) ||
          (c.type === "like" && this.hidesItem(c.id)),
      ) ?? false
    );
  }

  /** A change of the feed about something out of sight, by its key: an id, or two with a slash. */
  hidesKey(key: string): boolean {
    return key.split("/").some((id) => AN_ID.test(id) && this.#hides(id));
  }

  #hides(id: string): boolean {
    const { tables } = this.#lib;
    if (this.#gone.has(id) && !this.#isThere(id)) return true;
    switch (id.slice(0, 3)) {
      case "itm":
        return this.hidesItem(id);
      case "col":
        return this.hidesCollection(id);
      case "tag":
        return this.hidesTag(id) || this.hidesEmptyTag(id);
      case "sch":
        return this.hidesSearch(id);
      case "det": {
        const detail = tables.item_detail.get(id as never);
        return detail !== undefined && this.hidesItem(detail.itemId);
      }
      case "act": {
        const activity = tables.activities.find((a) => a.id === id);
        return activity !== undefined && this.hidesActivity(activity);
      }
      default: {
        const all = tables.activities.filter((a) => a.batchId === id);
        return all.length > 0 && all.every((a) => this.hidesActivity(a));
      }
    }
  }

  #isThere(id: string): boolean {
    const { item, collection, tag, search, item_detail } = this.#lib.tables;
    return [item, collection, tag, search, item_detail].some((table) => table.has(id as never));
  }

  /**
   * An agent's request, with an id that stands for nothing in place of each one that is out of its
   * sight: whatever the command, it then answers as for one that does not exist. `back` puts the
   * ids the agent sent into the answer again.
   */
  veil<T>(params: T): { params: T; back: <R>(answer: R) => R } {
    this.#named.clear();
    if (!this.#isAnyEver) return { params, back: (answer) => answer };
    const standIns = new Map<string, string>();
    const sent = new Map<string, string>();
    const veiled = swap(params, (id) => {
      if (!this.#hides(id)) return id;
      const known = standIns.get(id);
      if (known) return known;
      // An id of nothing. For an activity one that is in order right after it: `history.list` goes on
      // from there by the id alone, and others were made in the same millisecond.
      const standIn = id.startsWith("act")
        ? `${id}0`
        : (this.#lib.makeId(id.slice(0, 3) as never) as string);
      standIns.set(id, standIn);
      sent.set(standIn, id);
      return standIn;
    });
    return {
      params: veiled,
      back: (answer) => {
        const seen = this.bare(answer);
        return sent.size === 0 ? seen : renamed(seen, sent);
      },
    };
  }

  /**
   * An answer or an event without anything that is out of an agent's sight: such an id, and a record
   * that has one for its own, goes from the list or the field it is in. The id of an activity says
   * nothing by itself and stays; what the activity did, `history.list` keeps to itself.
   */
  bare<T>(answer: T): T {
    if (!this.#isAnyEver) return answer;
    return swap(answer, (id) =>
      /^(?:act|bat)/.test(id) || this.#named.has(id) || !this.#hides(id) ? id : GONE,
    );
  }
}

function swap<T>(value: T, by: (id: string) => string | typeof GONE): T {
  const go = (v: unknown): unknown => {
    if (typeof v === "string") return AN_ID.test(v) ? by(v) : v;
    if (Array.isArray(v)) {
      // A row begins with its item's id, and the rest of it is about that.
      const isRow = typeof v[0] === "string" && v.some((x) => typeof x !== "string");
      return isRow && go(v[0]) === GONE ? GONE : v.map(go).filter((x) => x !== GONE);
    }
    if (v === null || typeof v !== "object") return v;
    const own = (v as { id?: unknown }).id;
    if (typeof own === "string" && go(own) === GONE) return GONE;
    return Object.fromEntries(
      Object.entries(v)
        .map(([k, x]) => [k, go(x)] as const)
        .filter(([, x]) => x !== GONE),
    );
  };
  return go(value) as T;
}

/** Every text of an answer, its messages too, with the ids that were asked for. */
function renamed<T>(value: T, sent: ReadonlyMap<string, string>): T {
  let text = JSON.stringify(value);
  for (const [standIn, id] of sent) text = text.replaceAll(standIn, id);
  return JSON.parse(text) as T;
}
