// Which collection Sort offers for a save, if any, and the short list when it offers none. Pure:
// what was filed near it goes in, an answer comes out. scripts/choosing.ts plays it on the sample
// pictures with the real core's distances; the numbers below were chosen there.
import type { CollectionID } from "@squurl/api/types";

export interface OfferRule {
  nearest: number;
  falloff: number;
  share: number;
  backing: number;
  least: number;
}

/**
 * A picture's rule. The `nearest` filed pictures vote for the collections they are in, each by
 * how near it is compared with the nearest of all: one that is `falloff` farther counts about a
 * third (1/e). The leading collection is offered only with at least `share` of the vote, at least
 * `backing` pictures of its own, and at least `least` voters. An offer that is wrong costs more
 * than no offer: a wrong one is taken with Return before it is read.
 *
 * On the sample pictures, by the real core, it offers for 37 in 100 and is right 88 times in 100;
 * a plain vote of the nearest five offered for 36 and was right 84 times. The settings around these
 * do about as well, so nothing hangs on the last digit.
 */
export const OFFER: OfferRule = { nearest: 8, falloff: 0.05, share: 0.75, backing: 2, least: 5 };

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

interface Tally {
  weight: number;
  backing: number;
}

/** By look: `filed` holds the nearest filed pictures, nearest first (more than `nearest` are ignored). */
export function suggestByLook(filed: readonly FiledNear[], rule: OfferRule = OFFER): Suggestion {
  const voters = filed.slice(0, rule.nearest);
  const nearest = voters[0]?.distance;
  // Nothing filed looks like it: no offer, and "Similar items are in" would be untrue.
  if (nearest === undefined || nearest > SIMILAR_WITHIN) return NO_SUGGESTION;
  const tallies = new Map<CollectionID, Tally>();
  let all = 0;
  for (const v of voters) {
    const weight = Math.exp((nearest - v.distance) / rule.falloff);
    all += weight;
    // The list says where similar pictures are; one farther than that still dilutes the vote.
    vote(tallies, v.collectionIds, weight, v.distance <= SIMILAR_WITHIN);
  }
  return decide(tallies, all, voters.length >= rule.least ? rule : null);
}

/** By site: the collections of each filed link of the same site. */
export function suggestBySite(filed: readonly (readonly CollectionID[])[]): Suggestion {
  const tallies = new Map<CollectionID, Tally>();
  for (const ids of filed) vote(tallies, ids, 1, true);
  return decide(tallies, filed.length, SITE_OFFER);
}

function vote(
  tallies: Map<CollectionID, Tally>,
  ids: readonly CollectionID[],
  weight: number,
  counts: boolean,
): void {
  for (const id of ids) {
    const t = tallies.get(id);
    if (t) {
      t.weight += weight;
      t.backing += 1;
    } else if (counts) tallies.set(id, { weight, backing: 1 });
  }
}

/** The leaders, and the first as the offer when it passes `bar` and nothing draws with it. */
function decide(
  tallies: ReadonlyMap<CollectionID, Tally>,
  all: number,
  bar: { share: number; backing: number } | null,
): Suggestion {
  // A stable sort: equal weights keep the order they were met in, the nearest picture's first.
  const ranked = [...tallies].sort((a, b) => b[1].weight - a[1].weight);
  const likely = ranked.slice(0, LIKELY_MOST).map(([id]) => id);
  const [first, second] = ranked;
  if (!bar || !first) return { offer: null, likely };
  const clear = second === undefined || first[1].weight - second[1].weight > 1e-9;
  const agreed = first[1].weight / all >= bar.share - 1e-9 && first[1].backing >= bar.backing;
  return { offer: clear && agreed ? first[0] : null, likely };
}
