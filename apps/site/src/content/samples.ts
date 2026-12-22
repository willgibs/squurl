// The pictures the home's fragments show, in one list: some of the live demo's sample library, each
// drawn from its grid file under /samples/grid/. samples.json is chosen in brand/samples/picks.ts
// and written by `just samples`; the heights here are the page's own.
import home from "./samples.json" with { type: "json" };

/** A saved image: its sample picture and the card's height as drawn. */
export interface Art {
  id: string;
  h: number;
}

/** A collection's cover: one tall image and two small ones. */
export type Cover = readonly [tall: string, top: string, bottom: string];

/** A sample picture's grid file, as the page links it. */
export const gridPicture = (id: string): string => `/samples/grid/${id}.webp`;

const art = (ids: readonly string[], heights: readonly number[]): Art[] =>
  heights.map((h, i) => ({ id: ids[i] ?? "", h }));

/** Organize's "Collections" panel. */
export const COLLECTION_COVERS = home.covers as unknown as readonly Cover[];

/** The color Find searches for, by the app's name for it. */
export const FIND_COLOR: { name: string; color: string } = home.search;

/** Find's row of four results: the pictures of that color, nearest first. */
export const FIND_RESULTS: readonly Art[] = art(home.results, [160, 135, 150, 180]);

/** The phone's still (docs/design/site.md §5): two columns of three cards, the right one raised 36 px. */
export const PHONE_CARDS: readonly [readonly Art[], readonly Art[]] = [
  art(home.phone[0] ?? [], [160, 150, 130]),
  art(home.phone[1] ?? [], [190, 120, 170]),
];
