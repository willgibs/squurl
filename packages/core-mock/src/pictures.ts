// When the mock's pictures are there. A real core answers that a file is saved and makes its previews
// after that (`media.ready`): some milliseconds later, or minutes on a busy Mac. The mock has them with
// the save, so that a story stands at once. A library made with `late` takes its time as well: until
// a picture is made `items.media` says `pending`, and what the core cannot measure as it stores it
// (`unsized`) is 0 by 0.
import type { ItemID } from "@squurl/api/types";

export interface LatePictures {
  /** Milliseconds from the save to its picture. */
  after: number;
  /**
   * The first try comes to nothing: the item is told as one without a preview, as after a try that
   * had no time, and has its picture after as long again.
   */
  failsFirst?: boolean;
}

export class MockPictures {
  /** Every library's, for a story's picture addresses, which are asked for by item alone. */
  private static readonly notMade = new Set<ItemID>();
  private readonly waiting = new Map<ItemID, "pending" | "failed">();
  private readonly unsized = new Set<ItemID>();

  constructor(
    /** How late the pictures of the saves are that come in now. */
    private readonly lateNow: () => LatePictures | undefined,
    /** Tells of these items: with their previews, or that there are none so far. */
    private readonly tell: (ids: readonly ItemID[], made: boolean) => void,
    /** Reads the pictures that were made late: their save's own reading passed them over. */
    private readonly read: () => void,
  ) {}

  /** These are saved, and their pictures come when they come. `unsized` has no size before that. */
  begin(ids: readonly ItemID[], unsized: (id: ItemID) => boolean): void {
    const late = this.lateNow();
    if (!late) {
      this.tell(ids, true);
      return;
    }
    for (const id of ids) {
      this.waiting.set(id, "pending");
      MockPictures.notMade.add(id);
      if (unsized(id)) this.unsized.add(id);
    }
    const made = () => {
      if (!ids.some((id) => this.waiting.has(id))) return;
      for (const id of ids) {
        this.waiting.delete(id);
        this.unsized.delete(id);
        MockPictures.notMade.delete(id);
      }
      this.tell(ids, true);
      this.read();
    };
    const first = () => {
      if (!late.failsFirst || !ids.some((id) => this.waiting.has(id))) {
        made();
        return;
      }
      for (const id of ids) this.waiting.set(id, "failed");
      this.tell(ids, false);
      setTimeout(made, late.after);
    };
    setTimeout(first, late.after);
  }

  /** Makes every picture that waits, now. */
  finish(): void {
    const ids = [...this.waiting.keys()];
    if (ids.length === 0) return;
    this.waiting.clear();
    this.unsized.clear();
    for (const id of ids) MockPictures.notMade.delete(id);
    this.tell(ids, true);
  }

  /** What an item is told as whose picture is not made: null for every other. */
  waits(id: ItemID): "pending" | "failed" | null {
    return this.waiting.get(id) ?? null;
  }

  isUnsized(id: ItemID): boolean {
    return this.unsized.has(id);
  }

  /** Whether there is nothing at the address of an item's picture so far, in whichever library. */
  static isMade(id: ItemID): boolean {
    return !MockPictures.notMade.has(id);
  }
}
