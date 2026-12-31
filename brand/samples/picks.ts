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
  /** Loops taken as videos, each with the still picture of the same thing, which it stands in for. */
  loops: Record<string, string>;
  /** Newest first: the first launch shows the first few, the grid's first rows the next. */
  order: string[];
  /** Pictures that show the same thing, which never stand near each other. */
  related: string[][];
  collections: Collection[];
  /** In no collection, so in the Inbox, whatever their category says. */
  inbox: string[];
  /**
   * Screenshots of one app, in the order they were taken, a little apart: in the Inbox they are one
   * stack. `order` has them the other way round, side by side.
   */
  screenshots: { app: string; pictures: string[] }[];
  /** Who made what is on a picture: only names that stand on the pictures themselves. */
  makers: Record<string, string[]>;
  /**
   * A picture's own title or tags, where the set's no longer say what it shows, and the words in
   * it, where the Mac misreads them.
   */
  fix: Record<string, { title?: string; tags?: string[]; text?: string }>;
  boards: GivenBoard[];
  /**
   * What the site's home page looks for in this library, and what it shows of it. The answers, the
   * counts and the order are the library's own: the page is built from it, and the build stops and
   * says why when they no longer make the page.
   */
  home: {
    /**
     * The picture the page follows: saved, sorted, shelved and laid on a board. The newest of
     * those in the Inbox, as Sort starts with that one, and one the app offers a collection for.
     */
    picture: string;
    /** The color looked for first, and the color the satin behind it takes on. */
    color: string;
    satin: { color: string; word: string; like: string };
    /** Found in titles, in tags, and in one picture only by the text read in it. */
    word: string;
    /**
     * What the film in the first window looks for in everything at once, a word that finds a dozen
     * pictures of one color, and the one of them it goes to.
     */
    film: { word: string; open: string };
    /** The collections shown as shelves, under the one the app offers for `picture`. */
    shelves: string[];
    /** Three pictures that lie on a small board with `picture`: a tall one and two beside it. */
    beside: string[];
    /** The board shown large. Its last picture is put into the first row, between two others. */
    board: string;
    /**
     * The board whose pictures say what they are there for, and those the page goes through, one
     * after another, with what an agent reads of each.
     */
    said: { board: string; pictures: string[] };
  };
  /** The README's two pictures: an item opened, and a search for a color. */
  readme: { open: string; color: string };
}

const DAY = 86_400_000;
const list = (ids: string) => ids.trim().split(/\s+/);
/** Colors under each other beside pictures that are `h` tall. */
const down = (colors: string[], { x, h }: { x: number; h: number }) => {
  const each = Math.round((h - 16 * (colors.length - 1)) / colors.length);
  return colors.map((color, i) => ({ x, y: i * (each + 16), w: 80, h: each, color }));
};

export const PICKS: Picks = {
  // Every picture of this set is meant for the product.
  leaveOut: [],
  // Three are enough to show that a video is kept and plays; the smallest of the ten.
  loops: { "loop-02": "prod-02", "loop-04": "type-14", "loop-06": "prod-11" },
  order: list(`
    space-04 space-13 type-20 prod-16 prod-18 ui-42 flora-03 pack-28 comp-25 illus-25
    flora-01 brand-19 prod-06 space-14 ui-39 print-29 comp-21 loop-02 illus-20 line-22
    prod-08 space-12 line-24 ui-26 prod-17 line-25 space-11 ui-21 prod-12 brand-13
    ui-46 ui-45 ui-44 ui-43
    print-34 glass-23 mat-23 space-09 line-23 prod-05 type-16 line-21 ui-38 brand-18
    prod-09 ui-22 brand-11 pack-26 food-03 dith-08 print-33 flora-02 ui-29 type-12
    prod-01 pack-23 ui-31 prod-04 print-28 ui-30 prod-07 print-26 flora-05 pack-21
    type-15 ui-40 space-08 pack-24 illus-21 ui-27 print-23 comp-24 loop-06 ui-28
    space-06 type-18 prod-14 ui-32 print-24 type-19 ui-35 food-02 space-02 ui-41
    mat-26 print-31 ui-37 glass-22 space-03 ui-25 type-13 comp-22 pack-27 brand-15
    print-30 prod-10 mat-28 print-27 dith-09 glass-27 loop-04 print-25 space-05 glass-20
    print-20 prod-03 brand-12 pack-29 pat-04 mat-29 ui-36 flora-04 prod-15 space-10
    pat-03 brand-17 mat-27 pat-05 glass-26 mat-25 print-32 comp-23
  `),
  related: [
    ["prod-16", "prod-01", "ui-41"],
    ["prod-16", "ui-31"],
    ["space-13", "ui-31"],
    ["prod-12", "ui-31"],
    ["print-34", "space-08"],
    ["prod-18", "print-34"],
    ["ui-39", "brand-18"],
    ["prod-06", "ui-25", "print-33"],
    ["pack-26", "ui-37"],
    ["flora-05", "ui-36"],
    ["line-24", "flora-05"],
    ["ui-26", "ui-37"],
    ["prod-08", "print-30", "print-28"],
    ["pack-23", "ui-26"],
    ["mat-23", "ui-26"],
    ["loop-02", "prod-10", "ui-27"],
    ["prod-04", "ui-21"],
    ["space-04", "print-23"],
    ["pack-24", "brand-13"],
    ["print-24", "brand-11"],
    ["space-06", "brand-11"],
    ["flora-01", "dith-08"],
    ["flora-03", "ui-30"],
    ["line-22", "print-26"],
    ["space-05", "ui-22", "comp-21"],
    ["comp-24", "ui-38"],
    ["print-27", "ui-26"],
  ],
  collections: [
    { name: "Spaces", categories: ["Architecture"], also: ["illus-21", "illus-25"] },
    { name: "Products", categories: ["Product"] },
    { name: "Packaging", in: "Products", categories: ["Packaging"] },
    { name: "Interfaces", categories: ["Interface"] },
    { name: "Components", in: "Interfaces", categories: ["Components"], also: ["ui-40"] },
    { name: "Print", categories: ["Print"] },
    { name: "Identity", in: "Print", categories: ["Brand"], also: ["print-20"] },
    { name: "Letters", categories: ["Type"], also: ["print-23", "print-26"] },
    { name: "Materials", categories: ["Material", "Pattern", "3D"], also: ["line-22"] },
    {
      name: "Spirals",
      categories: ["Generative", "Dither"],
      also: ["flora-01", "flora-05", "mat-23", "glass-20", "space-04"],
    },
    { name: "Still life", categories: ["Botanical", "Food"], also: ["prod-14"] },
  ],
  // The paper dahlia is not filed yet: the home page tells of it being sorted (home.picture).
  // Sort offers Spirals for it and goes on to the rose courtyard, the one of these that looks most
  // like it, with Spaces. For the other four it offers nothing: they stand as near to one
  // collection as to another, as many pictures do.
  inbox: [
    ...["flora-01", "space-09", "flora-02", "illus-20", "prod-07", "glass-23"],
    ...["ui-43", "ui-44", "ui-45", "ui-46"],
  ],
  screenshots: [{ app: "Harbor", pictures: ["ui-43", "ui-44", "ui-45", "ui-46"] }],
  makers: {
    Halden: ["prod-10", "loop-02", "prod-12", "ui-21", "ui-27"],
    Orsund: ["prod-01", "ui-41"],
    "Ostra Press": ["print-20"],
  },
  // The words as they are lettered in the scenes, where glass, metal, cloth or an angle hides them.
  fix: {
    "brand-19": {
      text: "Harrow Weir\nLandscape architects\n4 Sluice Lane\nOdile Marsh\nPartner\nInes Calder\nThe Long House\nLow Meadow\nField notes\n2026",
    },
    "dith-09": { text: "pip" },
    "illus-21": { text: "CAFÉ" },
    "loop-02": {
      tags: ["product", "radio", "black", "industrial design"],
      text: "halden\nTR-7\nFM 97.8\nSTEREO",
    },
    "loop-04": { tags: ["type", "poster", "pink", "specimen"] },
    "loop-06": { tags: ["product", "retro", "pink", "industrial design"], text: "" },
    "pack-21": { text: "ambre\nEAU DE PARFUM\n50 ML" },
    "pack-23": { text: "Fern & Hollow\nBath oil, vetiver and wet stone\n250 ml" },
    "pack-24": {
      text: "Harbour Grey\nBlack tea with bergamot\nOrchard Rose\nWhite tea with quince\nFirst Light\nGreen tea with lemon balm",
    },
    "pack-26": {
      text: "Olmaro\nExtra virgin olive oil\nFirst press\nOctober harvest\n1 litre\nGrove no. 7",
    },
    "pack-27": { text: "tansy" },
    "pack-28": { text: "soot\nLamp black\nIron gall\nBlue hour" },
    "pack-29": {
      text: "Low Tide Coffee\nHouse\nWalnut, dark honey\nSlack water\nPlum, cedar\nNight boat\nCocoa, tar, salt",
    },
    "print-20": { text: "Ostra Press\nRelief printing\nand binding\nNo. 041" },
    "print-24": { text: "Winterhall\nW" },
    "print-25": {
      text: "The Long Field\nSalt\nQuiet Engines\nOrchard Hours\nA Minor Tide\nGlass Country\nNight Botany\nLedger of Birds\nNorthern Rooms\nPaper Weather\nThe Fifth Bell",
    },
    "print-34": {
      text: "The Weir\nThursday\nNo. 1,204\nHe still reads the river twice a day\nThree bridges, one river, eleven dots\nFerry runs late",
    },
    "prod-01": { text: "orsund\nAUTOMATIC\n200 M" },
    "prod-03": { text: "2 3 4\nQ W E\nA S D\nZ X C\nalt cmd" },
    "prod-05": { text: "ODDEN S4\nSAMPLER\nPAT 07\n124.0\nTRIM\nPITCH\nDECAY\nSEND" },
    "prod-06": { text: "ORSUND OPTIK\n50 mm 1:1.2\nASPHERICAL Ø 72" },
    "prod-07": { text: "" },
    "prod-10": { text: "halden\nTR-7\nFM 98.6\nSTEREO" },
    "prod-12": { text: "halden" },
    "prod-15": { text: "" },
    "prod-17": { text: "halden\n2614 008" },
    "space-05": { text: "" },
    "space-10": { text: "" },
    "type-12": { text: "late" },
    "type-13": { text: "GO SLOWLY\nARRIVE\nON TIME\nANYWAY\n07" },
    "type-15": { text: "&" },
    "type-18": { text: "Ag" },
    "ui-26": {
      text: "Fern & Hollow\nShop\nRefills\nJournal\nOne bottle, kept\nand filled for years\nBath oil\nHand balm\nHow refills\ncome round\nEmpty it\nSend it back\nPour again\nThree hundred paper petals\nThe long corridor\nA letter, four\ntimes a year",
    },
    "ui-27": {
      text: "halden\nRadios\nHeadphones\nRepairs\nJust the\nradio\nNo app, no\naccount, no\nupdates\nTurn the big knob until you hear something you like. That is the whole manual.\nFour more colors\nLagoon\nPeony\nIris\nChalk\nFM, and nothing else\nTwo D cells, 200 hours\nMade to be opened. Four screws, no glue.",
    },
    "ui-37": {
      text: "Olmaro\nOil\nGrove\nKitchen\nPressed\nbefore\nbreakfast\nWe pick at five and\npress by eight.\nPick\nMill\nPress\nGreen, then\npepper, then\nquiet\nThree tins\nQuarter\nLitre\nThree litres\nNext pressing is in\nOctober. Want a tin?",
    },
    "ui-41": {
      text: "orsund\nWatches\nMovement\nService\nVisit\nNothing\nto charge\nSeventeen jewels, because steel on\nsteel wears out and ruby does not.\nBalance\nTrain\nBridges\nThe dial, in\none green\n39 mm, steel\nGlass\nSapphire, both sides\n200 m\n72 h\nBook a visit",
    },
  },
  // A few words, colors and an arrow on two of them, as a designer would add, and on the first what
  // each picture is there for: the home page shows what an agent reads of it. The home page moves
  // the lamp about on "Late light" and shows its pictures only.
  boards: [
    {
      name: "Green, going round",
      age: 0.5 * DAY,
      blocks: [
        // The stair as tall as the two rows beside it, with the captions of the upper one.
        { layout: "rows", at: { x: 0, y: 0 }, scale: 2.1074, pictures: ["space-04"] },
        { layout: "rows", at: { x: 683, y: 0 }, pictures: ["mat-23"] },
        { layout: "rows", at: { x: 1015, y: 0 }, pictures: ["prod-01"] },
        { layout: "rows", at: { x: 683, y: 421 }, pictures: ["pack-23"] },
        { layout: "rows", at: { x: 1015, y: 421 }, pictures: ["print-24"] },
      ],
      takes: {
        "space-04": { kinds: ["layout"], words: "everything turns around one point" },
        "mat-23": { kinds: ["color"], words: "the green, with brass as a thin line" },
        "prod-01": { kinds: ["detail"], words: "one orange hand, all else quiet" },
        "pack-23": { kinds: ["type"], words: "a narrow serif on a plain label" },
        "print-24": { kinds: ["not_this"], words: "the wax seal, too solemn" },
      },
      words: [
        // On the bare foot of the stair's picture.
        { x: 34, y: 674, w: 580, h: 100, text: "Going round", size: "xl", face: "serif" },
        { x: 683, y: -84, w: 270, h: 33, text: "Green wants a little brass." },
      ],
      // The stair's own.
      colors: down(["#ebd3b0", "#2e5a39", "#5b7a5a", "#7d6a3e"], { x: -96, h: 800 }),
      // To the brass in the malachite's corner. It stays on the bare board, where its line takes
      // the ink that reads by day and by night: over a picture it would keep the board's.
      arrows: [{ x: 958, y: -67, w: 24, h: 59, start: "top_left", bend: -0.35 }],
    },
    {
      name: "Daylight",
      age: 3 * DAY,
      blocks: [
        {
          layout: "rows",
          at: { x: 0, y: 0 },
          pictures: ["space-14", "print-34", "mat-29", "pack-29", "glass-27", "brand-19"],
        },
      ],
      words: [
        {
          x: 0,
          y: -78,
          w: 720,
          h: 50,
          text: "Real materials, plain light",
          size: "l",
          face: "serif",
        },
      ],
      // The vase's plaster, the kitchen's oak, the coffee's green and the desk.
      colors: down(["#c8b8a9", "#aa7a52", "#7f7a5f", "#433630"], { x: 1126, h: 683 }),
    },
    {
      name: "Late light",
      age: 9 * DAY,
      // One row, with two small pictures over each other in two places. The home page moves the
      // lamp into it, so it is the last put down and lies on top.
      blocks: [
        { layout: "rows", at: { x: 0, y: 0 }, pictures: ["space-03"] },
        { layout: "rows", at: { x: 332, y: 0 }, scale: 0.5246, pictures: ["illus-25"] },
        { layout: "rows", at: { x: 332, y: 198 }, scale: 0.5246, pictures: ["illus-21"] },
        { layout: "rows", at: { x: 530, y: 0 }, pictures: ["prod-18"] },
        { layout: "rows", at: { x: 1194, y: 0 }, scale: 0.6052, pictures: ["type-12"] },
        { layout: "rows", at: { x: 1194, y: 192 }, scale: 0.6225, pictures: ["space-13"] },
        { layout: "rows", at: { x: 1459, y: 0 }, pictures: ["illus-20"] },
        { layout: "rows", at: { x: 862, y: 0 }, pictures: ["space-02"] },
      ],
    },
    {
      name: "Black on black",
      age: 14 * DAY,
      // The radio's dial moves: of the pictures on the boards, it alone plays under the pointer.
      blocks: [
        {
          layout: "rows",
          at: { x: 0, y: 0 },
          pictures: [
            "prod-16",
            "pack-28",
            "ui-38",
            "mat-28",
            "prod-12",
            "loop-02",
            "type-18",
            "brand-18",
          ],
        },
      ],
    },
    {
      name: "Words as pictures",
      age: 20 * DAY,
      blocks: [
        {
          layout: "rows",
          at: { x: 0, y: 0 },
          pictures: ["type-20", "type-12", "type-13", "type-16", "print-23", "type-19"],
        },
      ],
    },
  ],
  home: {
    picture: "flora-01",
    color: "#e1b809",
    satin: { color: "#b0a78f", word: "#7592b2", like: "#9aa89f" },
    word: "glass",
    film: { word: "green", open: "space-04" },
    shelves: ["Spaces", "Products"],
    beside: ["mat-23", "brand-11", "prod-01"],
    board: "Late light",
    said: { board: "Green, going round", pictures: ["mat-23", "prod-01", "print-24"] },
  },
  readme: { open: "space-04", color: "#f72652" },
};
