// The sample library's boards: a few pictures of library.json each, by file name, with words and
// colors beside them. This list is all there is to change when the pictures change. The colors are
// taken from the palettes of the pictures on the same board.
import type { GivenBoard } from "../given-boards.ts";

const DAY = 86_400_000;

export const SAMPLE_BOARDS: GivenBoard[] = [
  {
    name: "Birds and blossom",
    age: 2 * DAY,
    blocks: [
      {
        layout: "rows",
        at: { x: 0, y: 0 },
        pictures: ["aic-26735", "aic-46450", "aic-87064", "aic-25873", "met-54671", "met-56111"],
      },
    ],
    words: [
      { x: 0, y: -140, w: 700, h: 100, text: "Birds and blossom", size: "xl", face: "serif" },
    ],
    colors: ["#d8cea9", "#b89474", "#7c7963", "#4f4740"].map((color, i) => ({
      x: i * 96,
      y: 900,
      w: 80,
      h: 112,
      color,
    })),
  },
  {
    name: "Letterforms",
    age: 9 * DAY,
    blocks: [
      {
        layout: "grid",
        at: { x: 0, y: 0 },
        pictures: [
          "met-700315",
          "met-373134",
          "met-355507",
          "met-393335",
          "cma-168953",
          "met-14055",
        ],
      },
      {
        layout: "columns",
        at: { x: 1300, y: 0 },
        frame: "Title pages",
        pictures: ["cma-448810", "cma-159240"],
      },
    ],
    words: [{ x: 0, y: -90, w: 700, h: 50, text: "Alphabets to draw from", size: "l", bold: true }],
  },
  {
    name: "Poster wall",
    age: 20 * DAY,
    blocks: [
      {
        layout: "rows",
        at: { x: 0, y: 0 },
        pictures: [
          "aic-67194",
          "cma-129201",
          "aic-13602",
          "cma-143846",
          "cma-153129",
          "cma-171561",
        ],
      },
    ],
    colors: ["#13203b", "#3c4e49", "#a35e33", "#db9010", "#f4c989"].map((color, i) => ({
      x: -112,
      y: i * 112,
      w: 80,
      h: 96,
      color,
    })),
    words: [{ x: 0, y: -70, w: 600, h: 33, text: "Flat color, big lettering", muted: true }],
  },
];
