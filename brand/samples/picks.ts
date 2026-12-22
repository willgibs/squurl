// How the sample library is arranged: the one file to edit when the set changes, or when a picture
// should stand elsewhere. Pictures are named by their id in the set. README.md beside this says
// what each part does for a picture that is not named here, and for a name the set no longer has.
import type { GivenBoard } from "../../packages/core-mock/src/given-boards.ts";

export interface Collection {
  name: string;
  /** The collection it sits in. */
  in?: string;
  /** Every picture of these categories of the set. */
  categories?: string[];
  /** Pictures of other categories. */
  also?: string[];
}

export interface Picks {
  /** Not taken into the product. */
  leaveOut: string[];
  /** Newest first: the first launch shows the first few, the grid's first rows the next. */
  order: string[];
  /** Pictures that show the same thing, which never stand near each other. */
  related: string[][];
  collections: Collection[];
  /** In no collection, so in the Inbox, whatever their category says. */
  inbox: string[];
  /**
   * A picture's own title or tags, where the set's no longer say what it shows, and the words in
   * it, where the Mac misreads them.
   */
  fix: Record<string, { title?: string; tags?: string[]; text?: string }>;
  boards: GivenBoard[];
  /**
   * What the site's home page looks for in this library, and what it shows of it. The answers, the
   * counts and the order are the library's own: the page is built from it, and the build stops and
   * says why when they no longer make the page. The newest picture is the one the page follows.
   */
  home: {
    /** The color looked for first, and the color the satin behind it takes on. */
    color: string;
    satin: { color: string; word: string; like: string };
    /** Found in titles, in tags, and in one picture only by the text read in it. */
    word: string;
    /** The collections shown as shelves, under the one the app offers for the newest picture. */
    shelves: string[];
    /** Three pictures that lie on a small board with the newest: a tall one and two beside it. */
    beside: string[];
    /** The board shown large. Its last picture is put into the first row, between two others. */
    board: string;
  };
  /** The README's two pictures: an item opened, and a search for a color. */
  readme: { open: string; color: string };
}

const DAY = 86_400_000;
const list = (ids: string) => ids.trim().split(/\s+/);

export const PICKS: Picks = {
  // The set's own notes call these its weakest.
  leaveOut: list(`
    comp-14 glass-21 line-11 mat-20 print-03 print-08 space-07 type-11 ui-12 ui-13
  `),
  order: list(`
    space-04 type-10 prod-06 flora-02 space-01 illus-20 ui-22 pack-20 prod-01 line-21
    glass-22 print-20 illus-21 type-12 mat-23 space-06 pack-22 prod-03 print-06 flora-01
    pack-23 print-24 space-05 ui-23 mat-22 prod-04 space-02 print-21 glass-20 brand-10
    pat-03 prod-07 ui-20 pack-21 print-25 line-22 print-23 type-13 space-03 mat-21
    prod-05 ui-25 glass-23 brand-11 dith-08 prod-02 ui-21 print-14 ui-24
  `),
  related: [
    ["prod-04", "ui-21"],
    ["space-04", "print-23"],
    ["pack-20", "brand-10"],
    ["pack-23", "ui-24"],
    ["prod-06", "ui-25"],
    ["print-24", "brand-11"],
    ["space-06", "brand-11"],
    ["flora-01", "dith-08"],
    ["space-05", "ui-22"],
  ],
  collections: [
    { name: "Spaces", categories: ["Architecture"], also: ["illus-21"] },
    { name: "Products", categories: ["Product"] },
    {
      name: "Packaging",
      in: "Products",
      categories: ["Packaging"],
      also: ["brand-10", "print-21"],
    },
    { name: "Interfaces", categories: ["Interface"] },
    { name: "Print", categories: ["Print", "Brand"] },
    { name: "Letters", categories: ["Type"], also: ["print-06", "print-14", "print-23"] },
    {
      name: "Materials",
      categories: ["Material", "Pattern", "3D"],
      also: ["line-22"],
    },
    {
      name: "Spirals",
      categories: ["Generative", "Dither"],
      also: ["flora-01", "mat-23", "glass-20"],
    },
  ],
  // The stair, the newest of all, is not filed yet: the home page tells of it being sorted.
  // Sort then goes to the invitation, the one that looks most like it, and has a place for both.
  inbox: ["space-04", "flora-02", "illus-20", "prod-07", "print-24", "glass-23"],
  fix: {
    "type-10": { tags: ["type", "3d", "playful"] },
    "space-03": { title: "Mirror gate, dunes at dusk" },
    "space-04": { tags: ["architecture", "stairs", "green", "minimal"] },
    "space-05": { text: "" },
    "illus-21": { text: "CAFÉ" },
    "pack-20": { text: "aranca\nBLOOD ORANGE SODA\n330 ML" },
    "prod-01": { text: "meridian\nAUTOMATIC\n200 M" },
    "prod-03": { text: "2 3 4\nQ W E\nA S D\nZ X C\nalt cmd" },
    "print-06": {
      text: "OPEN STUDIO\nSAT 14 DEC\n11 – 6\nPrints, zines\nand one very large press.\nHOLLOW CROWN PRESS\nRISO\n2 INKS\n140 COPIES",
    },
    "print-20": { text: "Ostra Press\nRelief printing\nand binding\nNo. 041" },
    "print-25": {
      text: "The Long Field\nSalt\nQuiet Engines\nOrchard Hours\nA Minor Tide\nGlass Country\nNight Botany\nLedger of Birds\nNorthern Rooms\nPaper Weather\nThe Fifth Bell",
    },
    "type-13": { text: "GO SLOWLY\nARRIVE\nON TIME\nANYWAY\n07" },
    "ui-24": {
      text: "Slow water,\ngreen glass\nOils and balms poured in small batches. Send the\nbottle back and we will fill it again, for as long as it\nlasts.\nShop the oils\nHow refills work\nFern & Hollow",
    },
    "brand-10": {
      text: "aranca\nCold since 1961\nBlood orange, bitter lemon, fig\nPeel slowly. Drink fast.\nPeel #FFB52E\nPith #FF8FA8\nFoam #FFF3DF",
    },
  },
  // Pictures only: the app has no way yet to put words, colors or arrows on a board.
  boards: [
    {
      name: "Green, going round",
      age: 0.5 * DAY,
      blocks: [
        // The stair as tall as the two rows beside it.
        { layout: "rows", at: { x: 0, y: 0 }, scale: 2.0389, pictures: ["space-04"] },
        { layout: "columns", at: { x: 661, y: 0 }, pictures: ["mat-23", "prod-01"] },
        {
          layout: "columns",
          at: { x: 661, y: 395 },
          pictures: ["pack-23", "print-24"],
        },
      ],
    },
    {
      name: "Late light",
      age: 9 * DAY,
      // One row, with two small pictures over each other in two places. The home page moves the
      // lamp into it, so it is the last put down and lies on top.
      blocks: [
        { layout: "rows", at: { x: 0, y: 0 }, pictures: ["space-03"] },
        { layout: "rows", at: { x: 332, y: 0 }, scale: 0.5246, pictures: ["mat-21"] },
        { layout: "rows", at: { x: 332, y: 198 }, scale: 0.5246, pictures: ["illus-21"] },
        { layout: "rows", at: { x: 530, y: 0 }, pictures: ["space-01"] },
        { layout: "rows", at: { x: 1194, y: 0 }, scale: 0.6052, pictures: ["type-12"] },
        { layout: "rows", at: { x: 1194, y: 192 }, scale: 0.6225, pictures: ["brand-10"] },
        { layout: "rows", at: { x: 1459, y: 0 }, pictures: ["illus-20"] },
        { layout: "rows", at: { x: 862, y: 0 }, pictures: ["space-02"] },
      ],
    },
    {
      name: "Words as pictures",
      age: 20 * DAY,
      blocks: [
        {
          layout: "rows",
          at: { x: 0, y: 0 },
          pictures: ["type-10", "type-12", "type-13", "print-14", "print-06", "print-23"],
        },
      ],
    },
  ],
  home: {
    color: "#3c624a",
    satin: { color: "#5b8c70", word: "#7592b2", like: "#bfa57f" },
    word: "glass",
    shelves: ["Spaces", "Products"],
    beside: ["mat-23", "brand-11", "prod-01"],
    board: "Late light",
  },
  readme: { open: "space-04", color: "#2440c8" },
};
