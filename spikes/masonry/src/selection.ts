// Selection that stays O(changes), not O(library): select-all is a flag plus
// an exception set, so Cmd-A on 50k items allocates nothing.
export class Selection {
  constructor(
    readonly all = false,
    readonly set: ReadonlySet<number> = new Set(),
  ) {}

  has(id: number): boolean {
    return this.all ? !this.set.has(id) : this.set.has(id);
  }

  size(total: number): number {
    return this.all ? total - this.set.size : this.set.size;
  }

  static none(): Selection {
    return new Selection();
  }

  static everything(): Selection {
    return new Selection(true);
  }

  static of(ids: Iterable<number>): Selection {
    return new Selection(false, new Set(ids));
  }

  toggle(id: number): Selection {
    const next = new Set(this.set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return new Selection(this.all, next);
  }

  /** Union with explicit ids (used by additive lasso). */
  union(ids: Iterable<number>): Selection {
    const next = new Set(this.set);
    for (const id of ids) {
      if (this.all) next.delete(id);
      else next.add(id);
    }
    return new Selection(this.all, next);
  }
}
