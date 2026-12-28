/** The boards of the design (Indigo, Greens, Green Room and the rest), as the core would hold them. */

import { layoutBoxes, placeNew } from "@squurl/api/board-layout";
import { captionLength } from "@squurl/api/board-take";
import { boxOfArrow } from "../arrow.ts";
import type { BoardItem, BoardNode } from "../model.ts";
import { iid, int, item, nid, rng, words } from "../testing/gen.ts";
import { itemOf, ratio, SAMPLES } from "./samples.ts";

export interface SampleBoard {
  name: string;
  nodes: BoardNode[];
  items: BoardItem[];
}

type Extra = Partial<Omit<BoardNode, "id" | "frameId">> & { frameId?: string };

/** Numbers things in the order they are written, as if each had been put in front. */
function board(name: string, things: [string, Extra][]): SampleBoard {
  const nodes = things.map(([id, { frameId, ...n }], i): BoardNode => {
    const at = { x: 0, y: 0, w: 1, h: 1, z: i + 1, ...n, id: nid(id) };
    return frameId ? { ...at, frameId: nid(frameId) } : at;
  });
  const shown = new Set(nodes.flatMap((n) => n.item?.itemId ?? []));
  return { name, nodes, items: [...shown].map((id) => itemOf(id)) };
}

const pic = (id: string, x: number, y: number, w: number): Extra => ({
  x,
  y,
  w,
  h: w / ratio(id),
  item: { itemId: iid(id) },
});
type Style = Partial<NonNullable<BoardNode["text"]>>;
const text = (x: number, y: number, w: number, h: number, t: string, style: Style = {}): Extra => ({
  x,
  y,
  w,
  h,
  text: { ...words(t), ...style },
});
const color = (x: number, y: number, w: number, h: number, c: string): Extra => ({
  x,
  y,
  w,
  h,
  color: { color: c },
});

const frame = (x: number, y: number, w: number, h: number, title: string): Extra => ({
  x,
  y,
  w,
  h,
  frame: { title },
});

const INKS = ["#1b3c6e", "#407396", "#91a5a2", "#d7d3c0", "#c8562f"];

/** Pictures at different scales, words in the space they leave, an arrow and a frame. */
export function indigo({ frame = true, wave = true } = {}): SampleBoard {
  const things: [string, Extra][] = [
    ["title", text(3, -16, 280, 100, "Indigo", { size: "xl", face: "serif" })],
    [
      "lead",
      text(3, 112, 356, 66, "Blue that looks dyed, not printed. Paper first, ink second.", {
        muted: true,
      }),
    ],
    ...INKS.map((c, i): [string, Extra] => [`c${i}`, color(i * 73.6, 316, 57.6, 100, c)]),
    ["sea", pic("aic-130521", 0, 432, 352)],
    ["leaf", pic("met-285421", 368, 0, 440.7)],
    ["book", pic("met-813852", 368, 635.5, 440.7)],
    ["vase", pic("cma-447759", 824.7, 0, 309.2)],
    ["tile", pic("met-447014", 824.7, 391.1, 309.2)],
    ["vats", pic("met-287838", 824.7, 716.9, 309.2)],
    ["crane", pic("aic-26199", 1149.9, 0, 318)],
  ];
  if (wave) {
    const { box, start } = boxOfArrow({ x: 1350, y: 780 }, { x: 1308, y: 697 });
    things.push(
      ["wave", text(1153, 792, 306, 66, "This wave for the endpapers, one color, no outline.")],
      ["arrow", { ...box, arrow: { start, bend: -0.17 } }],
    );
  }
  if (frame) {
    things.push(
      ["cover", { x: 1508, y: 0, w: 420, h: 960, frame: { title: "Cover" } }],
      ["algae", { ...pic("met-286656", 1524, 16, 388), frameId: "cover" }],
      ["bamboo", { ...pic("cma-151974", 1524, 507.2, 388), frameId: "cover" }],
      [
        "cloth",
        {
          ...text(
            1528,
            812,
            372,
            99,
            "Bare cloth. The title stamped in white. No jacket, no coating, nothing on the back.",
          ),
          frameId: "cover",
        },
      ],
    );
  }
  return board("Indigo", things);
}

const LOOSE: [string, number, number, number][] = [
  ["met-452512", 60, 30, 330],
  ["cma-123616", 350, -20, 250],
  ["aic-135", 640, 60, 230],
  ["met-216471", 905, 0, 330],
  ["aic-1908", 90, 330, 215],
  ["met-386440", 385, 372, 262],
  ["met-7551", 700, 440, 220],
  ["cma-370537", 960, 330, 260],
];
/** Eight pictures as they were dropped, and the same tidied. */
export const greens = (): SampleBoard =>
  board(
    "Greens",
    LOOSE.map(([id, x, y, w]) => [id, pic(id, x, y, w)]),
  );

/** The board an agent makes, `now` the last thing it placed. */
export function greenRoom(): SampleBoard {
  const H = 590;
  const w = H * ratio("cma-123616");
  const x3 = 376 + w;
  const leaf = 300 / ratio("met-386440");
  const hb = H - leaf - 16;
  const shown = hb / (300 / ratio("met-452512"));
  return board("Green Room", [
    ["title", text(0, -14, 300, 50, "Green Room", { size: "l", face: "serif" })],
    [
      "lead",
      text(2, 52, 340, 66, "Glaze, silk and leaf. Quiet greens only; nothing emerald.", {
        muted: true,
      }),
    ],
    ...["#142810", "#6d7e5d", "#9ba3a0", "#dcceb6"].map((c, i): [string, Extra] => [
      `c${i}`,
      color(i * 90, 174, 74, 102, c),
    ]),
    ["silk", pic("met-216471", 0, H - 344 / ratio("met-216471"), 344)],
    ["vase", pic("cma-123616", 360, 0, w)],
    ["leaf", pic("met-386440", x3, 0, 300)],
    [
      "now",
      {
        x: x3,
        y: leaf + 16,
        w: 300,
        h: hb,
        item: { itemId: iid("met-452512"), crop: { x: 0, y: 0.1, w: 1, h: shown } },
      },
    ],
  ]);
}

/** What the core makes of a selection from the library (`boards.create`). */
export function vessels(): SampleBoard {
  const ids = [
    "cma-83459",
    "cma-123616",
    "met-39649",
    "cma-447759",
    "aic-10902",
    "aic-135",
    "cma-170282",
  ];
  const { boxes } = placeNew(
    "rows",
    ids.map((id) => ({ ratio: ratio(id), area: 120_000 })),
    16,
    {},
  );
  return board(
    "Vessels",
    ids.map((id, i) => [id, { ...boxes[i], item: { itemId: iid(id) } }]),
  );
}

const THEMES: Record<string, string> = {
  posters: "Posters",
  architecture: "Buildings",
  colour: "Color",
  letters: "Letters",
  books: "Books",
  pattern: "Pattern",
  woodblock: "Woodblock",
  "ceramics-glass": "Glazes",
  objects: "Objects",
  botanical: "Botanical",
  photographs: "Photographs",
  diagrams: "Diagrams",
  geometry: "Geometry",
  dress: "Dress",
};

/**
 * A board of `count` things: a frame for each theme, five across, full of pictures. `own` makes
 * every one an item of its own, whose picture is fetched and kept apart, as in a real library.
 */
export function everything(count: number, own = false): SampleBoard {
  const r = rng(7);
  const themes = Object.keys(THEMES).filter((t) => SAMPLES.some((s) => s.theme === t));
  const each = Math.ceil((count - themes.length) / themes.length);
  const things: [string, Extra][] = [];
  let left = count - themes.length;
  for (const [f, theme] of themes.entries()) {
    const these = SAMPLES.filter((s) => s.theme === theme);
    const n = Math.min(each, left);
    left -= n;
    const pick = Array.from(
      { length: n },
      () => these[int(r, 0, these.length - 1)] as (typeof these)[0],
    );
    const boxes = layoutBoxes(
      "rows",
      pick.map((s) => ({ ratio: s.width / s.height, area: 72_000 })),
    );
    const w = Math.max(...boxes.map((b) => b.x + b.w));
    const h = Math.max(...boxes.map((b) => b.y + b.h));
    const wide = Math.sqrt(each * 72_000 * 1.6) * 1.12 + 32;
    const [x0, y0] = [(f % 5) * (wide + 260), Math.floor(f / 5) * (wide * 0.78)];
    things.push([
      `f${f}`,
      { x: x0, y: y0, w: w + 32, h: h + 32, frame: { title: THEMES[theme] ?? theme } },
    ]);
    for (const [i, b] of boxes.entries()) {
      const id = `f${f}-${i}`;
      const s = pick[i] as (typeof these)[0];
      const at = { ...b, x: x0 + 16 + b.x, y: y0 + 16 + b.y };
      things.push([
        id,
        { ...at, item: { itemId: iid(own ? `${s.id}~${f}-${i}` : s.id) }, frameId: `f${f}` },
      ]);
    }
  }
  return board("Everything, 2026", things);
}

/** Every kind of thing the board draws itself, and the ones it cannot: no pictures. */
export function marks(): SampleBoard {
  const arrow = (id: string, x0: number, y0: number, x1: number, y1: number, bend: number) => {
    const { box, start } = boxOfArrow({ x: x0, y: y0 }, { x: x1, y: y1 });
    return [id, { ...box, arrow: { start, bend } }] as [string, Extra];
  };
  const made = board(
    "Marks",
    [
      ["xl", text(40, 40, 520, 100, "Settle", { size: "xl", face: "serif" })],
      ["l", text(40, 160, 420, 50, "A quieter second line", { size: "l", bold: true })],
      [
        "m",
        text(
          40,
          236,
          380,
          99,
          "Words sit on the board itself, wrap at their width and keep four sizes.",
          { muted: true },
        ),
      ],
      ["s", text(40, 356, 300, 46, "key: 1B3C6E\nstock: 120 gsm", { size: "s", face: "mono" })],
      ...INKS.map((c, i): [string, Extra] => [`c${i}`, color(40 + i * 90, 440, 74, 102, c)]),
      arrow("bowed", 620, 300, 540, 190, 0.2),
      arrow("straight", 520, 480, 640, 420, 0),
      ["frame", { x: 680, y: 80, w: 520, h: 480, frame: { title: "Cover" } }],
      ["empty", { x: 696, y: 96, w: 240, h: 180, item: {}, frameId: "frame" }],
      ["later", { x: 952, y: 96, w: 232, h: 180, frameId: "frame" }],
      ["note", { x: 696, y: 292, w: 240, h: 150, item: { itemId: iid("note") }, frameId: "frame" }],
      ["link", { x: 952, y: 292, w: 232, h: 150, item: { itemId: iid("link") }, frameId: "frame" }],
      [
        "inside",
        {
          ...text(700, 462, 480, 66, "A frame holds what lies in it, and takes it along."),
          frameId: "frame",
        },
      ],
    ].filter(([id]) => id !== "note" && id !== "link") as [string, Extra][],
  );
  for (const [id, kind, x] of [
    ["note", "note", 696],
    ["link", "url", 952],
  ] as const) {
    const n = {
      id: nid(id),
      x,
      y: 292,
      w: x === 696 ? 240 : 232,
      h: 150,
      z: 50,
      frameId: nid("frame"),
    };
    made.nodes.push({ ...n, item: { itemId: iid(id) } });
    made.items.push({ ...item(id, 0, 0), kind });
  }
  return made;
}

/** Titles where people put them: on a light, a dark and a busy picture, over an edge, on a color. */
export function titled(): SampleBoard {
  const title: Style = { size: "l", bold: true };
  return board("Titles", [
    ["light", pic("cma-132618", 0, 0, 380)],
    ["dark", pic("met-436305", 400, 0, 380)],
    ["busy", pic("aic-1990", 800, 0, 300)],
    ["snow", pic("met-37193", 200, 340, 380)],
    ["blue", color(620, 340, 200, 200, "#2f5fd0")],
    ["yellow", color(840, 340, 200, 200, "#e8c23a")],
    ["on-light", text(20, 16, 262, 50, "Living room", title)],
    ["on-dark", text(420, 16, 170, 50, "Supper", title)],
    ["on-busy", text(830, 150, 232, 50, "Wallpaper", title)],
    ["small", text(832, 206, 130, 33, "for the hall")],
    ["over-edge", text(20, 420, 442, 50, "A cabin in the hills", title)],
    ["on-blue", text(640, 360, 90, 50, "Ink", title)],
    ["gray", text(640, 416, 150, 23, "a second line", { size: "s", muted: true })],
    ["own", text(860, 360, 150, 50, "Ochre", { ...title, color: "#ffffff" })],
    ["bare", text(20, 610, 380, 33, "Quiet, warm, nothing on the floor")],
  ]);
}

/** Arrows where people draw them: on and across pictures, from the board, over an edge, to a thing. */
export function arrowsOnPictures(): SampleBoard {
  const arrow = (id: string, x0: number, y0: number, x1: number, y1: number, bend = 0.17) => {
    const { box, start } = boxOfArrow({ x: x0, y: y0 }, { x: x1, y: y1 });
    return [id, { ...box, arrow: { start, bend } }] as [string, Extra];
  };
  return board("Arrows on pictures", [
    ["light", pic("cma-132618", 0, 0, 380)],
    ["dark", pic("met-436305", 420, 0, 380)],
    ["busy", pic("aic-1990", 840, 0, 300)],
    ["snow", pic("met-37193", 200, 360, 380)],
    ["blue", color(640, 360, 180, 200, "#2f5fd0")],
    ["yellow", color(840, 420, 180, 160, "#e8c23a")],
    arrow("in-light", 60, 220, 190, 90),
    arrow("in-dark", 470, 200, 620, 80),
    arrow("in-busy", 880, 300, 1040, 120),
    arrow("light-dark", 280, 60, 520, 40, 0.1),
    arrow("dark-busy", 720, 220, 920, 60, -0.2),
    arrow("from-board", 60, 620, 330, 470),
    arrow("to-edge", 560, 660, 640, 565, -0.2),
    arrow("on-colors", 700, 520, 930, 470, 0.25),
    arrow("across", 120, 330, 1180, 640, -0.12),
    arrow("bare", 1080, 480, 1180, 560, 0),
  ]);
}

/** Frames laid over pictures and a color, so that their titles lie there. */
export function titledFrames(): SampleBoard {
  return board("Frames on pictures", [
    ["light", pic("cma-132618", 0, 0, 380)],
    ["dark", pic("met-436305", 400, 0, 380)],
    ["busy", pic("aic-1990", 800, 0, 300)],
    ["snow", pic("met-37193", 200, 340, 380)],
    ["blue", color(620, 340, 200, 200, "#2f5fd0")],
    ["on-light", frame(20, 60, 200, 120, "Living room")],
    ["on-dark", frame(420, 60, 200, 120, "Supper")],
    ["on-busy", frame(830, 180, 220, 120, "Wallpaper for the hall")],
    ["over-edge", frame(130, 420, 240, 120, "A cabin in the hills")],
    ["on-blue", frame(640, 400, 160, 100, "Ink")],
    ["bare", frame(860, 640, 200, 60, "Nothing here yet")],
  ]);
}

type Take = NonNullable<NonNullable<BoardNode["item"]>["take"]>;
const taking = (kinds: Take["kinds"], words?: string): Take => ({
  kinds,
  ...(words ? { words } : {}),
});
const taken = (id: string, x: number, y: number, w: number, take: Take, crop?: Crop): Extra => ({
  x,
  y,
  w,
  h: crop ? (w / ratio(id)) * (crop.h / crop.w) : w / ratio(id),
  item: { itemId: iid(id), take, ...(crop ? { crop } : {}) },
});
type Crop = NonNullable<NonNullable<BoardNode["item"]>["crop"]>;

/** Captions under pictures of every shape, on the bare board, a color and another picture. */
export const takes = (): SampleBoard =>
  board("What Each Is For", [
    ["wide", taken("met-441755", 0, 0, 460, taking(["type"], "how the numerals sit"))],
    ["plain", pic("aic-135", 500, 0, 220)],
    ["tall", taken("cma-123616", 760, 0, 130, taking(["color", "mood"], "wet clay in the shade"))],
    ["tiny", taken("met-386440", 930, 0, 56, taking(["layout"]))],
    ["not", taken("met-216471", 1090, 0, 260, taking(["not_this"], "too glossy"))],
    [
      "crop",
      taken("met-285421", 0, 420, 300, taking(["detail"], "this edge, where the leaf turns"), {
        x: 0.2,
        y: 0.3,
        w: 0.45,
        h: 0.25,
      }),
    ],
    [
      "long",
      taken(
        "met-452512",
        340,
        420,
        300,
        taking(
          ["color", "type", "layout", "mood", "detail"],
          "the green against the gray, the thin rule under each name, and how much of the page is left with nothing on it",
        ),
      ),
    ],
    ["ink", color(700, 400, 320, 420, "#1b3c6e")],
    ["onInk", taken("aic-1908", 760, 420, 200, taking(["not_this", "type"], "swashes"))],
    ["under", pic("met-447014", 1060, 400, 330)],
    ["onPicture", taken("cma-370537", 1100, 430, 180, taking(["mood"], "quiet, late in the day"))],
    ["words", taken("met-422002", 0, 760, 220, taking([], "only the way it is lit"))],
  ]);

const REFERENCES: [string, Take?][] = [
  ["cma-680110", taking(["color"], "the blue, not the white")],
  ["met-422002", taking(["type"])],
  ["aic-6488"],
  ["aic-13496", taking(["layout"], "one thing to a page, and the caption far from it")],
  ["met-446648", taking(["mood"])],
  ["aic-46247", taking(["not_this"], "too busy")],
  ["aic-25201", taking(["detail"], "the seam")],
  ["cma-159058"],
  ["met-447013", taking(["color", "type"], "ink on rough paper")],
  ["met-441755", taking(["layout"])],
  ["cma-153760", taking(["mood"], "morning")],
  ["met-337306", taking(["not_this", "color"], "keep the drawing, lose the red")],
];
/** Twelve references as Tidy Up lays them out, with room for what each is for. */
export function references(layout: "rows" | "columns" | "grid" = "rows"): SampleBoard {
  const boxes = layoutBoxes(
    layout,
    REFERENCES.map(([id, take]) => ({
      ratio: ratio(id),
      area: 120_000,
      ...(take ? { caption: captionLength(take) } : {}),
    })),
  );
  return board(
    "References",
    REFERENCES.map(([id, take], i) => [
      id,
      { ...boxes[i], item: { itemId: iid(id), ...(take ? { take } : {}) } },
    ]),
  );
}
