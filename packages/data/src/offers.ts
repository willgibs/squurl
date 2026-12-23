// Which collection Sort offers for a save, if any, and the short list when it offers none. Pure:
// what was filed near it goes in, an answer comes out. scripts/choosing.ts plays it on two sets
// of pictures with the real core's distances; the numbers below were chosen there.
import type { CollectionID } from "@squurl/api/types";

export interface OfferRule {
  near: number;
  apart: number;
  backing: number;
  collections: number;
}

/**
 * A picture's rule. A collection stands as far from the picture as its `backing` nearest pictures
 * do on average. The nearest one is offered when it stands within `near`, and every other at least
 * `apart` times as far. Where fewer than `collections` hold anything, none is offered: most of
 * what comes then is of a new kind, and little is there to tell it by. An offer that is wrong
 * costs more than no offer: a wrong one is taken with Return before it is read.
 *
 * With 50 in the Inbox and the rest filed, by the real core, it offers for 33 in 100 of the museum's
 * pictures and for 10 in 100 of the sample library's, and is right 88 times in 100 on both (give or
 * take 6 and 12: they are few). A vote of the nearest eight, without asking whether they are near,
 * is right as often on the museum's and 70 times on the samples; and where the right collection
 * does not exist yet it offers one 27 times in 100 there, this 9 times.
 *
 * The two numbers were chosen on each set and tried on the other: 0.30 and 1.3 on the museum's,
 * 0.34 and 1.25 on the samples. Tried beside them, and no better on the set they were not chosen
 * on: what the Mac says a picture shows, its colors, how much text is in it, what was filed last,
 * what was offered wrongly, and how near a collection's pictures are to each other.
 */
export const OFFER: OfferRule = { near: 0.33, apart: 1.25, backing: 2, collections: 3 };

/**
 * A link's rule: the collection that holds most of its site's filed links, when there are two or
 * more of them there and they are at least two thirds of all.
 */
export const SITE_OFFER = { share: 2 / 3, backing: 2 } as const;

/**
 * The farthest a filed picture may look for its collection to stand under "Similar items are in".
 * Looser than a line that says "like": the list holds the nearest there are, and with 0.4 the right
 * collection was missing from it more often (small libraries: 65 times in 100 there, not 69).
 */
export const SIMILAR_WITHIN = 0.45;
/** The most collections in the short list. */
export const LIKELY_MOST = 3;
/** The short list is made of this many filed pictures, or of all that are similar. */
const LIST_FROM = 8;

export interface Suggestion {
  /** The one collection to offer, or null. */
  offer: CollectionID | null;
  /** Where the nearest are, the likeliest first, the offer included: at most three. */
  likely: readonly CollectionID[];
}

export const NO_SUGGESTION: Suggestion = { offer: null, likely: [] };

/** A filed picture near the one being sorted, and the collections it is in. */
export interface FiledNear {
  distance: number;
  collectionIds: readonly CollectionID[];
}

/**
 * A picture's suggestion by its look. The filed pictures go in nearest first, until one is farther
 * than `horizon`: then what `suggestion` says holds. `sizes`: how many items each collection
 * holds, of those that hold any.
 */
export class ByLook {
  /** Each collection's nearest pictures, at most `backing` of them. */
  private readonly nearest = new Map<CollectionID, number[]>();
  private seen = 0;
  /** Where the nearest two collections stand of those that have enough pictures. */
  private first = Number.POSITIVE_INFINITY;
  private second = Number.POSITIVE_INFINITY;

  constructor(
    private readonly sizes: ReadonlyMap<CollectionID, number>,
    private readonly rule: OfferRule = OFFER,
  ) {}

  add({ distance, collectionIds }: FiledNear): void {
    const { backing } = this.rule;
    this.seen++;
    for (const id of collectionIds) {
      const own = this.nearest.get(id) ?? [];
      if (own.length === backing) continue;
      this.nearest.set(id, own);
      own.push(distance);
      if (own.length < backing) continue;
      const far = mean(own);
      this.second = Math.min(this.second, Math.max(this.first, far));
      this.first = Math.min(this.first, far);
    }
  }

  /** A filed picture farther than this changes nothing. */
  get horizon(): number {
    const { near, apart, backing } = this.rule;
    // A collection that comes to stand within this can be offered, or stand in another's way.
    // Where two stand in each other's way already, only one nearer than both can be offered.
    const drawn = this.second < apart * this.first;
    const within = Math.min(apart * near, drawn ? this.first : apart * this.first);
    let far = this.seen < LIST_FROM ? Math.max(within, SIMILAR_WITHIN) : within;
    for (const [id, own] of this.nearest) {
      const lacks = backing - own.length;
      // With one very near, the next may be a good deal farther and the two still be within it.
      if (lacks > 0 && !this.all(id, own))
        far = Math.max(far, (within * backing - sum(own)) / lacks);
    }
    return far;
  }

  get suggestion(): Suggestion {
    const { near, apart, backing, collections } = this.rule;
    // A stable sort: of two that stand equally far, the one met first comes first.
    const ranked = [...this.nearest].sort((a, b) => mean(a[1]) - mean(b[1]));
    const similar = ranked.filter(([, own]) => (own[0] as number) <= SIMILAR_WITHIN);
    const likely = similar.slice(0, LIKELY_MOST).map(([id]) => id);
    // One that holds too few to be offered can still stand in the way, as when it was just made.
    const [first, second] = ranked.filter(
      ([id, own]) => own.length === backing || this.all(id, own),
    );
    const sure =
      first !== undefined &&
      first[1].length === backing &&
      mean(first[1]) <= near &&
      (second === undefined || mean(second[1]) >= apart * mean(first[1])) &&
      this.sizes.size >= collections;
    return { offer: sure ? first[0] : null, likely };
  }

  /** Whether these are all that a collection holds, which the count may not show yet. */
  private all(id: CollectionID, own: readonly number[]): boolean {
    return (this.sizes.get(id) ?? 0) <= own.length;
  }
}

/** By site: the collections of each filed link of the same site. */
export function suggestBySite(filed: readonly (readonly CollectionID[])[]): Suggestion {
  const links = new Map<CollectionID, number>();
  for (const id of filed.flat()) links.set(id, (links.get(id) ?? 0) + 1);
  // A stable sort here too: the newest link's first.
  const ranked = [...links].sort((a, b) => b[1] - a[1]);
  const likely = ranked.slice(0, LIKELY_MOST).map(([id]) => id);
  const [first, second] = ranked;
  const sure =
    first !== undefined &&
    first[1] >= SITE_OFFER.backing &&
    first[1] >= SITE_OFFER.share * filed.length - 1e-9 &&
    first[1] !== second?.[1];
  return { offer: sure ? first[0] : null, likely };
}

const sum = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0);
const mean = (list: readonly number[]): number => sum(list) / list.length;
