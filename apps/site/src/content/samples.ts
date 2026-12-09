// The pictures the home's fragments show, in one list (round 19, R19-1). Until the sample library
// lands they are flat color blocks; lane SL1 swaps in real sample pictures by changing this file
// alone. The fragments and the phone still only read from here.

/** A saved image, drawn as flat sample art: a ground, a disc and a bar, like the sample library. */
export interface Art {
  h: number;
  bg: string;
  /** Disc: left and top as fractions of the card, size as a fraction of its width. */
  disc: [left: number, top: number, size: number, fill: string];
  bar: [height: number, fill: string];
}

/** A collection's cover: one tall image and two small ones. */
export type Cover = readonly [tall: string, top: string, bottom: string];

/** Organize's "Collections" panel: three covers. */
export const COLLECTION_COVERS: readonly Cover[] = [
  ["#E4422B", "#2440C8", "#161616"],
  ["#EFE6D6", "#121212", "#1F3A2E"],
  ["#CFE3D3", "#C8A57A", "#F4EEE4"],
];

/** Find's row of four results. */
export const FIND_RESULTS: readonly Art[] = [
  { h: 160, bg: "#E4422B", disc: [0.4, 0.22, 0.5, "#141414"], bar: [2, "#141414"] },
  { h: 135, bg: "#F2C9A0", disc: [0.56, 0.18, 0.26, "#E4572E"], bar: [25, "#3B2A26"] },
  { h: 150, bg: "#161616", disc: [0.46, 0.3, 0.44, "#F2C230"], bar: [12, "#2F55D4"] },
  { h: 180, bg: "#F3D7C4", disc: [0.34, 0.26, 0.32, "#F08A5D"], bar: [5, "#1B1B1B"] },
];

/** The phone's still (handoff 5): two columns of three cards, the right one raised 36 px. */
export const PHONE_CARDS: readonly [readonly Art[], readonly Art[]] = [
  [
    FIND_RESULTS[0] as Art,
    FIND_RESULTS[2] as Art,
    { h: 130, bg: "#E9DFD0", disc: [0.18, 0.3, 0.36, "#B4552D"], bar: [12, "#D8CCBA"] },
  ],
  [
    { h: 190, bg: "#1F3A2E", disc: [0.52, 0.58, 0.22, "#EDE4CF"], bar: [1, "#EDE4CF"] },
    { h: 120, bg: "#CFE3D3", disc: [0.3, 0.3, 0.4, "#1F5C3F"], bar: [5, "#2E7A55"] },
    { h: 170, bg: "#D7E1E8", disc: [0.3, 0.24, 0.4, "#4E5A63"], bar: [20, "#BEB9B0"] },
  ],
];
