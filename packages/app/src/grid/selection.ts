// The selection model. A Selection stays O(changes), not O(library): select
// all is a flag plus an exception set, so Cmd-A on 50,000 items allocates
// nothing. Pure values; every operation returns a new Selection.

export class Selection<Id> {
  private constructor(
    /** When true, everything is selected except `set`. */
    readonly all: boolean,
    readonly set: ReadonlySet<Id>,
  ) {}

  static none<Id>(): Selection<Id> {
    return new Selection<Id>(false, new Set());
  }

  static everything<Id>(): Selection<Id> {
    return new Selection<Id>(true, new Set());
  }

  static of<Id>(ids: Iterable<Id>): Selection<Id> {
    return new Selection<Id>(false, new Set(ids));
  }

  has(id: Id): boolean {
    return this.all ? !this.set.has(id) : this.set.has(id);
  }

  size(total: number): number {
    return this.all ? Math.max(0, total - this.set.size) : this.set.size;
  }

  isEmpty(total: number): boolean {
    return this.size(total) === 0;
  }

  toggle(id: Id): Selection<Id> {
    const next = new Set(this.set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return new Selection(this.all, next);
  }

  /** All of them out when all are in, else all in: a stack is one thing to a press. */
  toggleAll(ids: readonly Id[]): Selection<Id> {
    return ids.every((id) => this.has(id)) ? this.exclude(ids) : this.union(ids);
  }

  /**
   * Keeps only the explicit ids that pass (ids that left the query). Returns this selection
   * unchanged when nothing was dropped.
   */
  retain(keep: (id: Id) => boolean): Selection<Id> {
    let dropped = false;
    const next = new Set<Id>();
    for (const id of this.set) {
      if (keep(id)) next.add(id);
      else dropped = true;
    }
    return dropped ? new Selection(this.all, next) : this;
  }

  /** Adds ids to the selection. */
  union(ids: Iterable<Id>): Selection<Id> {
    const next = new Set(this.set);
    for (const id of ids) {
      if (this.all) next.delete(id);
      else next.add(id);
    }
    return new Selection(this.all, next);
  }

  /** Takes ids out of the selection. */
  exclude(ids: Iterable<Id>): Selection<Id> {
    const next = new Set(this.set);
    for (const id of ids) {
      if (this.all) next.add(id);
      else next.delete(id);
    }
    return new Selection(this.all, next);
  }

  /** Materialises the selected ids in query order (use sparingly; select all walks every id). */
  toArray(ids: Iterable<Id>): Id[] {
    if (!this.all) {
      const out: Id[] = [];
      for (const id of ids) if (this.set.has(id)) out.push(id);
      return out;
    }
    const out: Id[] = [];
    for (const id of ids) if (!this.set.has(id)) out.push(id);
    return out;
  }
}

export interface SelectionState<Id> {
  selection: Selection<Id>;
  /** Layout index that Shift-ranges extend from, or -1. */
  anchor: number;
}

export interface Modifiers {
  /** Cmd on macOS (Ctrl elsewhere). */
  toggle: boolean;
  shift: boolean;
}

/** What a place in the layout holds: one id, or those of a stack. */
export type IdsAt<Id> = (i: number) => Id | readonly Id[];

const idsOf = <Id>(at: Id | readonly Id[]): readonly Id[] => (Array.isArray(at) ? at : [at as Id]);

/** Ids for the inclusive index range between a and b, in query order. */
export function rangeIds<Id>(idsAt: IdsAt<Id>, a: number, b: number): Id[] {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const out: Id[] = [];
  for (let i = lo; i <= hi; i++) out.push(...idsOf(idsAt(i)));
  return out;
}

/**
 * What a drag from a card carries (board R11-5): the whole selection when the card is part of it,
 * else that card alone, `all` of it where it is a stack, and the selection stays as it is.
 */
export function dragSelection<Id>(
  id: Id,
  selection: Selection<Id>,
  all: readonly Id[] = [id],
): Selection<Id> {
  return selection.has(id) ? selection : Selection.of(all);
}

/**
 * Click semantics, Finder style:
 * - plain click selects only that item and moves the anchor;
 * - Cmd-click toggles it and moves the anchor;
 * - Shift-click selects the range from the anchor (Cmd-Shift adds the range).
 */
export function clickSelect<Id>(
  state: SelectionState<Id>,
  idx: number,
  idsAt: IdsAt<Id>,
  mods: Modifiers,
): SelectionState<Id> {
  const own = idsOf(idsAt(idx));
  if (mods.shift && state.anchor >= 0) {
    const ids = rangeIds(idsAt, state.anchor, idx);
    const selection = mods.toggle ? state.selection.union(ids) : Selection.of(ids);
    return { selection, anchor: state.anchor };
  }
  if (mods.toggle) return { selection: state.selection.toggleAll(own), anchor: idx };
  return { selection: Selection.of(own), anchor: idx };
}

/**
 * Keyboard focus moves: plain selects the new item; Shift extends the range
 * from the anchor; Cmd moves focus only.
 */
export function keyboardSelect<Id>(
  state: SelectionState<Id>,
  idx: number,
  idsAt: IdsAt<Id>,
  mods: Modifiers,
): SelectionState<Id> {
  if (mods.toggle && !mods.shift) return state;
  if (mods.shift) {
    const anchor = state.anchor >= 0 ? state.anchor : idx;
    return { selection: Selection.of(rangeIds(idsAt, anchor, idx)), anchor };
  }
  return { selection: Selection.of(idsOf(idsAt(idx))), anchor: idx };
}

/** Lasso: the hits replace the selection, or are added to `base` when additive. */
export function lassoSelect<Id>(
  base: Selection<Id>,
  hits: Iterable<Id>,
  additive: boolean,
): Selection<Id> {
  return additive ? base.union(hits) : Selection.of(hits);
}
