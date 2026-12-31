/**
 * What Play goes through, round and round: the grid's order, or a shuffled one that stays the same, so
 * that Back always leads to what was there before.
 */
export class Order<Id> {
  private ids: Id[];
  private at: number;

  constructor(
    private readonly own: readonly Id[],
    start: Id | undefined,
    private shuffled: boolean,
    private readonly random: () => number = Math.random,
  ) {
    this.ids = [...own];
    this.at = Math.max(0, start === undefined ? 0 : own.indexOf(start));
    if (shuffled) this.mix();
  }

  get current(): Id | undefined {
    return this.ids[this.at];
  }

  /** What comes `by` places on, or back, from the one that stands. */
  peek(by: number): Id | undefined {
    const { length } = this.ids;
    return this.ids[(((this.at + by) % length) + length) % length];
  }

  goTo(id: Id): void {
    const at = this.ids.indexOf(id);
    if (at >= 0) this.at = at;
  }

  /** Something of which there is nothing to see. */
  leaveOut(id: Id): void {
    const at = this.ids.indexOf(id);
    if (at < 0) return;
    this.ids.splice(at, 1);
    this.left.add(id);
    if (at < this.at) this.at -= 1;
    else if (this.at >= this.ids.length) this.at = 0;
  }
  private readonly left = new Set<Id>();

  /** From the one that stands, on through the others in no order, or in the grid's again. */
  shuffle(on: boolean): void {
    if (on === this.shuffled) return;
    this.shuffled = on;
    if (on) {
      this.mix();
      return;
    }
    const { current } = this;
    this.ids = this.own.filter((id) => !this.left.has(id));
    this.at = Math.max(0, current === undefined ? 0 : this.ids.indexOf(current));
  }

  private mix(): void {
    const { ids } = this;
    const [first] = ids.splice(this.at, 1);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j] as Id, ids[i] as Id];
    }
    if (first !== undefined) ids.unshift(first);
    this.at = 0;
  }
}
