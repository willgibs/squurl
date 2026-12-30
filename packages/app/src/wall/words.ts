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
  note: '500 100px ui-serif, "New York", Georgia, serif',
  link: "600 100px system-ui, -apple-system, sans-serif",
  file: "700 100px system-ui, -apple-system, sans-serif",
} as const;
/** The space between two lines, in sizes of the type; and the largest type, in shares of the tile. */
const LEADING = { note: 1.12, link: 1.08, file: 1 } as const;
const LARGEST = { note: 0.24, link: 0.2, file: 0.34 } as const;
/** Smaller than this, in points, type is lines. */
const LINES = 3.2;

type Draws = Pick<
  OffscreenCanvasRenderingContext2D,
  "font" | "fillStyle" | "fillRect" | "fillText" | "measureText" | "textBaseline" | "globalAlpha"
> & { letterSpacing: string };

/** The words in lines no wider than `room`; null where one word is wider than that by itself. */
export function linesOf(
  words: string,
  room: number,
  wide: (text: string) => number,
): string[] | null {
  // A site is cut at its dots, for it has no spaces.
  const parts = words.includes(" ") ? words.split(" ") : words.split(/(?<=.)(?=\.)/);
  const between = words.includes(" ") ? " " : "";
  const lines: string[] = [];
  for (const part of parts) {
    const last = lines.at(-1);
    const joined = last === undefined ? part : `${last}${between}${part}`;
    if (last !== undefined && wide(joined) <= room) lines[lines.length - 1] = joined;
    else if (wide(part) <= room) lines.push(part);
    else return null;
  }
  return lines;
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
  at.font = FACES[kind];
  at.letterSpacing = kind === "note" ? "-0.5px" : "-2px";
  // Measured once at 100 points: a width grows with the size.
  const measured = new Map<string, number>();
  const wide = (text: string) => {
    let width = measured.get(text);
    if (width === undefined) {
      width = at.measureText(text).width / 100;
      measured.set(text, width);
    }
    return width;
  };
  let size = Math.sqrt(w * h) * LARGEST[kind];
  let lines: string[] | null = null;
  for (let step = 0; step < 24; step++) {
    lines = linesOf(words, room, (text) => wide(text) * size);
    if (lines && lines.length * size * LEADING[kind] <= high) break;
    size *= 0.92;
  }
  if (!lines) {
    // One word that never fits is as large as the room is wide.
    size = Math.min(size, room / Math.max(0.01, wide(words)));
    lines = [words];
  }
  const leading = size * LEADING[kind];
  if (size < LINES) {
    at.globalAlpha = 0.45;
    lines.slice(0, Math.max(1, Math.floor(high / leading))).forEach((line, i) => {
      at.fillRect(inset, inset + i * leading, Math.min(room, wide(line) * size), leading * 0.45);
    });
    at.globalAlpha = 1;
    return;
  }
  at.font = FACES[kind].replace("100px", `${size}px`);
  at.letterSpacing = `${(kind === "note" ? -0.005 : -0.02) * size}px`;
  at.textBaseline = "alphabetic";
  // A note begins at the top as a page does; a name stands at the foot as a label does.
  const top = kind === "note" ? inset : h - inset - lines.length * leading;
  lines.forEach((line, i) => {
    at.fillText(line, inset, top + i * leading + size * 0.86);
  });
}
