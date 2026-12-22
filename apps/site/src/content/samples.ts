// The pictures the home's fragments show, in one list (round 19, R19-1): public-domain museum
// works from the demo's sample library (brand/samples/manifest.json), each drawn from its grid
// file under /samples/grid/. The fragments and the phone still only read from here.

/** A saved image: its sample picture and the card's height as drawn. */
export interface Art {
  id: string;
  h: number;
}

/** A collection's cover: one tall image and two small ones. */
export type Cover = readonly [tall: string, top: string, bottom: string];

/** A sample picture's grid file, as the page links it. */
export const gridPicture = (id: string): string => `/samples/grid/${id}.webp`;

/** Organize's "Collections" panel: Pattern, Woodblock prints, and Ceramics & glass. */
export const COLLECTION_COVERS: readonly Cover[] = [
  ["met-208146", "aic-13496", "aic-1908"],
  ["aic-130521", "aic-25201", "aic-26199"],
  ["aic-46247", "met-670804", "aic-135"],
];

/** Find's row of four results. */
export const FIND_RESULTS: readonly Art[] = [
  { id: "cma-153129", h: 160 },
  { id: "cma-143846", h: 135 },
  { id: "met-400534", h: 150 },
  { id: "met-919442", h: 180 },
];

/** The phone's still (docs/design/site.md §5): two columns of three cards, the right one raised 36 px. */
export const PHONE_CARDS: readonly [readonly Art[], readonly Art[]] = [
  [
    { id: "aic-130521", h: 160 },
    { id: "met-285421", h: 150 },
    { id: "cma-129201", h: 130 },
  ],
  [
    { id: "met-447014", h: 190 },
    { id: "cma-141703", h: 120 },
    { id: "aic-6488", h: 170 },
  ],
];
