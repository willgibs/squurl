// What stands on the wall for a thing without a picture: a note its first words, a link the name of
// its site, a file what kind it is. Each is set as type on a ground of its own, as a poster is, so that
// it is a color among the pictures from afar and itself close up. The grounds are the same in light and
// in dark, as a picture's own colors are.
import type { Item } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";
import { httpAddress } from "../shell/address.ts";

export interface TileWords {
  kind: "note" | "link" | "file";
  words: string;
  /** Which of its kind's grounds it stands on. */
  ground: number;
}

/** A tile says about this much, in characters: more would be too small to be type. */
const FIRST = 72;

/** The first words of a text, whole ones, with "…" where more follow. */
export function firstWords(text: string, most = FIRST): string {
  const all = cleanUntrustedText(text.replace(/\s+/g, " ").trim(), 1000);
  if (all.length <= most) return all;
  const cut = all.slice(0, most + 1);
  const end = cut.lastIndexOf(" ");
  // Languages without spaces are cut where the room ends.
  return `${(end > most / 2 ? cut.slice(0, end) : cut.slice(0, most)).replace(/[\s,;:.–-]+$/, "")}…`;
}

/** The site of an address as people say it. */
function siteOf(url: string | undefined): string {
  const address = httpAddress(url);
  return address ? new URL(address).hostname.replace(/^www\./, "") : "";
}

/** "PDF" of "plan.pdf"; of a file without such an end what its type says, and "File" at last. */
function kindOf({ fileName, mime }: Pick<Item, "fileName" | "mime">): string {
  const end = /\.([a-z0-9]{1,5})$/i.exec(fileName ?? "")?.[1];
  const type = /^[a-z]+\/([a-z0-9]{1,5})$/i.exec(mime ?? "")?.[1];
  return (end ?? type)?.toUpperCase() ?? "File";
}

/** The same for one item each time. */
function pick(id: string, of: number): number {
  let sum = 7;
  for (let i = 0; i < id.length; i++) sum = (sum * 31 + id.charCodeAt(i)) >>> 0;
  return sum % of;
}

/** What a thing's tile says; null for one that nothing can be said of yet. */
export function wordsOf(item: Item): TileWords | null {
  const at = (kind: TileWords["kind"], words: string): TileWords | null =>
    words ? { kind, words, ground: pick(item.id, GROUNDS[kind].length) } : null;
  switch (item.kind) {
    case "note":
      return at("note", firstWords(item.note ?? item.title ?? ""));
    case "url":
    case "post":
      return at("link", siteOf(item.url) || siteOf(item.sourceUrl) || firstWords(item.title ?? ""));
    case "file":
      return at("file", kindOf(item));
    // One that no frame could be taken of says its kind, as on its card.
    case "video":
      return item.width && item.height ? null : at("file", kindOf(item));
    default:
      // A picture that has not been made yet keeps its color.
      return null;
  }
}

/** Paper for notes, a deep color for a site, card for a file: each with the ink that is read on it. */
const GROUNDS = {
  note: [
    ["#f3e9d2", "#3a2f1b"],
    ["#f1dcd2", "#4a2419"],
    ["#dfe7d3", "#26351c"],
    ["#d8e3ea", "#1b303d"],
    ["#e6deee", "#33244a"],
  ],
  link: [
    ["#1f3a5f", "#e8f0fa"],
    ["#22483c", "#e4f3ea"],
    ["#5a2a3a", "#fae8ec"],
    ["#3d3563", "#ece8fb"],
    ["#5b3a1e", "#faeedd"],
  ],
  file: [["#c9cdd2", "#22262b"]],
} as const satisfies Record<TileWords["kind"], readonly (readonly [string, string])[]>;

const FACES = {
  note: (size: number) => `500 ${size}px ui-serif, "New York", Georgia, serif`,
  link: (size: number) => `600 ${size}px system-ui, -apple-system, sans-serif`,
  file: (size: number) => `700 ${size}px system-ui, -apple-system, sans-serif`,
} as const;
/** In sizes of the type: the space between two lines, and that between two letters. */
const LEADING = { note: 1.14, link: 1.1, file: 1 } as const;
const TRACKING = { note: -0.005, link: -0.015, file: -0.02 } as const;
/** The largest type, in shares of the tile's side. */
const LARGEST = { note: 0.24, link: 0.2, file: 0.36 } as const;
/** Smaller than this, in points, type is lines. */
const LINES = 3.2;
/** Each try is this much smaller than the one before. */
const LESS = 0.93;

type Draws = Pick<
  OffscreenCanvasRenderingContext2D,
  "font" | "fillStyle" | "fillRect" | "fillText" | "measureText" | "textBaseline" | "globalAlpha"
> & { letterSpacing: string };

/** Where a line may end: at a space, before a dot and after a hyphen of an address, and between the
 * letters of scripts that are written without spaces. */
const ENDS =
  /(?<=\s)|(?<=\S)(?=\.\S)|(?<=-)(?=\S)|(?<=[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}])(?=[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}])/u;

/** The words in lines no wider than `room`; null where a part is wider than that by itself. */
export function linesOf(
  words: string,
  room: number,
  wide: (text: string) => number,
): string[] | null {
  const lines: string[] = [];
  for (const part of words.split(ENDS)) {
    const joined = (lines.at(-1) ?? "") + part;
    if (lines.length > 0 && wide(joined.trimEnd()) <= room) lines[lines.length - 1] = joined;
    else if (wide(part.trimEnd()) <= room) lines.push(part);
    else return null;
  }
  return lines.map((line) => line.trimEnd());
}

/**
 * Draws a tile of `w` by `h` points at the canvas's origin: the type as large as lets every word stand
 * there. The canvas is scaled to points by whoever asks.
 */
export function drawWords(at: Draws, { kind, words, ground }: TileWords, w: number, h: number) {
  const grounds = GROUNDS[kind];
  const [paper, ink] = grounds[ground % grounds.length] as readonly [string, string];
  at.fillStyle = paper;
  at.fillRect(0, 0, w, h);
  at.fillStyle = ink;
  const side = Math.min(w, h);
  const inset = side * 0.1;
  const [room, high] = [w - 2 * inset, h - 2 * inset];
  const face = FACES[kind];
  // Measured at each size: the system's faces have other shapes for small type, and those are wider.
  const wide = (text: string) => at.measureText(text).width;
  let size = Math.sqrt(w * h) * LARGEST[kind];
  let lines: string[] = [];
  for (let step = 0; step < 40; step++, size *= LESS) {
    at.font = face(size);
    at.letterSpacing = `${TRACKING[kind] * size}px`;
    const fit = linesOf(words, room, wide);
    if (fit && fit.length * size * LEADING[kind] <= high) {
      lines = fit;
      break;
    }
  }
  const leading = size * LEADING[kind];
  if (size < LINES) {
    at.globalAlpha = 0.45;
    lines.slice(0, Math.max(1, Math.floor(high / leading))).forEach((line, i) => {
      at.fillRect(inset, inset + i * leading, Math.min(room, wide(line)), leading * 0.45);
    });
    at.globalAlpha = 1;
    return;
  }
  at.textBaseline = "alphabetic";
  // A note begins at the top as a page does; a name stands at the foot as a label does.
  const top = kind === "note" ? inset : h - inset - lines.length * leading;
  lines.forEach((line, i) => {
    at.fillText(line, inset, top + i * leading + size * 0.86);
  });
}
