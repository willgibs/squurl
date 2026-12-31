// A save without a picture is set as type: a note is its own words,
// large when they are few, and its opening alone when they are many; a link is its address, the site in ink and the path quiet, or its title
// over its site; a file or a frameless video leads with its extension. A save whose file is missing
// is set as a file and says that it is missing.
// Every outside text passes the shared cleaner first; the words are only ever text, never markup.
import { isPage, PAGE_LOW, PAGE_TALL } from "@squurl/api/page-card";
import type { Item, ItemKind } from "@squurl/api/types";
import { keptAsFile } from "@squurl/data";
import { cleanUntrustedText, Icon } from "@squurl/ui";
import { ArrowUpRight, FileQuestion } from "lucide-react";
import { type CSSProperties, Fragment, type ReactElement } from "react";
import type { GridWords, PageRule } from "../grid/index.ts";
import { addressParts, middle, siteOf } from "./address.ts";
import { byteWords, isUndrawn, typeWord } from "./details.ts";
import { cleanName, itemLabel, itemName } from "./labels.ts";
import { CARD_FILE_MISSING } from "./messages.ts";
import type { CardSize } from "./views.ts";

/** What a card without a picture says, worked out once per record. */
export type CardText =
  | { kind: "note"; title: string; text: string; amount: number }
  /** `title` is empty on a link known by its address alone; `foot` is its site, or what it is. */
  | { kind: "link"; title: string; url: string; foot: string }
  | { kind: "file"; lead: string; name: string; meta: string };

/** The kinds that show words when they have no picture; a note always does. */
const FALLBACK: ReadonlySet<ItemKind> = new Set(["url", "post", "file", "video"]);

/** Enough of a note for the largest card; the rest is never drawn. */
const NOTE_CHARS = 4000;
/** A cleaned note line's cap, in characters as the person sees them (the card clips by lines). */
const NOTE_LINE_MAX = 2000;
const BREAK = /\r\n|[\n\r\u2028\u2029]/;

// Records are replaced, never mutated, when they change (as labels.ts relies on).
const texts = new WeakMap<Item, CardText | null>();

/** The words of a card without a picture, or null for a kind that never shows words. */
export function cardText(item: Item): CardText | null {
  let t = texts.get(item);
  if (t === undefined) {
    t = compute(item);
    texts.set(item, t);
  }
  return t;
}

function compute(item: Item): CardText | null {
  if (item.kind === "note") {
    const lines = (item.note ?? "")
      .slice(0, NOTE_CHARS)
      .split(BREAK)
      .map((line) => cleanUntrustedText(line, NOTE_LINE_MAX));
    // The note's own breaks stay, blank lines between paragraphs included; none at either end.
    while (lines.length > 0 && lines[0] === "") lines.shift();
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    const title = cleanName(item.title);
    const text = lines.join("\n");
    const amount = item.textAmount ?? 0;
    // A title alone is the note's words.
    if (!text) return { kind: "note", title: "", text: title || itemLabel(item), amount };
    return { kind: "note", title, text, amount };
  }
  if (!FALLBACK.has(item.kind) && !isUndrawn(item)) return null;
  if (item.kind === "url" || item.kind === "post") {
    const url = item.url ?? "";
    const kind = item.kind === "url" ? "Link" : "Post";
    const title = cleanName(item.title, NAME_MAX) || (url ? "" : itemName(item) || itemLabel(item));
    return { kind: "link", title, url, foot: (title && url ? siteOf(url) : "") || kind };
  }
  return fileText(item);
}

/** Longer than any title the schema allows (500). */
const NAME_MAX = 1000;

/** A save kept as a file, by its type, name and size (a missing picture's card too). */
function fileText(item: Item): CardText {
  // Whole here (not `fileWords`, which cuts its end): the card cuts the middle, to its width.
  const name = itemName(item) || itemLabel(item);
  const kind = item.kind === "video" ? "Video" : item.kind === "file" ? "" : "Image";
  const size = item.byteSize !== undefined ? byteWords(item.byteSize) : "";
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(item.fileName ?? "")?.[1];
  const lead = ext?.toUpperCase() || typeWord(item) || "File";
  return { kind: "file", lead, name, meta: [kind, size].filter(Boolean).join(" · ") || "File" };
}

/** A card's name in one line: the title, else the address, else the file name, else the note. */
export function oneLine(t: CardText): string {
  if (t.kind === "note") return t.title || (t.text.split("\n", 1)[0] ?? "");
  return t.kind === "link" ? t.title || addressParts(t.url).join("/") : t.name;
}

/** Room kept at a card's bottom for a caption: 10 + 28 + 10. */
const CLEAR = 48;

interface Type {
  /** The card's inset, at its sides and at its top and bottom. */
  x: number;
  y: number;
  /** Running words, a note's. */
  size: number;
  line: number;
  /** A few words, set large: a short note, a link's address or title. */
  big: number;
  bigLine: number;
  /** A longer address or title, still a headline. */
  mid: number;
  midLine: number;
  /** A file's extension. */
  lead: number;
  leadLine: number;
  /** A file's name. */
  name: number;
  nameLine: number;
  /** The quiet line at the foot. */
  meta: number;
  metaLine: number;
}

/**
 * A card's type by its size. Given to the words as custom properties, so the lines
 * counted here are the lines drawn.
 */
const TYPE: Record<CardSize, Type> = {
  small: {
    x: 13,
    y: 12,
    size: 13,
    line: 20,
    big: 16,
    bigLine: 21,
    mid: 13,
    midLine: 18,
    lead: 22,
    leadLine: 26,
    name: 13,
    nameLine: 17,
    meta: 12,
    metaLine: 16,
  },
  medium: {
    x: 16,
    y: 14,
    size: 14,
    line: 21,
    big: 19,
    bigLine: 25,
    mid: 15,
    midLine: 20,
    lead: 28,
    leadLine: 32,
    name: 13,
    nameLine: 18,
    meta: 12,
    metaLine: 16,
  },
  large: {
    x: 20,
    y: 18,
    size: 16,
    line: 24,
    big: 24,
    bigLine: 31,
    mid: 18,
    midLine: 24,
    lead: 36,
    leadLine: 40,
    name: 15,
    nameLine: 20,
    meta: 14,
    metaLine: 19,
  },
};

const px = (n: number) => `${n}px`;
const styles = Object.fromEntries(
  (Object.keys(TYPE) as CardSize[]).map((size) => {
    const t = TYPE[size];
    const vars: Record<string, string> = { "--sq-card-inset": `${t.y}px ${t.x}px` };
    for (const role of ["size", "big", "mid", "lead", "name", "meta"] as const) {
      const line = role === "size" ? t.line : t[`${role}Line`];
      vars[`--sq-card-${role}`] = `${t[role]}px / ${line}px var(--sq-font-ui)`;
    }
    return [size, vars as CSSProperties];
  }),
) as Record<CardSize, CSSProperties>;

// ------------------------------------------------------------------ a note

/** What one line break adds to a note's `textAmount`; the rest is ems. */
const AMOUNT_BREAK = 1000;
/** Up to so many ems (about a sentence) in up to three lines of its own, a note is set large. */
const BIG_EMS = 30;
const BIG_BREAKS = 2;
/** The most lines a note's card is tall enough for, and never more than keep it as wide as tall. */
const NOTE_LINES = 12;
/** What a line loses, in ems, to the word that did not fit on it. */
const LOST = 1.5;

/** A few words: set large. */
export function isBigNote(amount: number): boolean {
  return amount % AMOUNT_BREAK <= BIG_EMS && amount <= BIG_BREAKS * AMOUNT_BREAK + BIG_EMS;
}

/**
 * How many lines a note takes in a card `w` px wide, from how much text it holds and nothing else:
 * the grid never measures text to lay out. Checked against WebKit at every card width over some
 * 10,000 cases, texts in five scripts and lists of short and long lines: the lines it takes or one
 * more in 97 of 100, one too few in 2.
 */
export function noteLines(amount: number, w: number, size: CardSize): number {
  const t = TYPE[size];
  const ems = amount % AMOUNT_BREAK;
  const breaks = Math.floor(amount / AMOUNT_BREAK);
  const measure = (w - 2 * t.x) / (isBigNote(amount) ? t.big : t.size);
  if (breaks === 0 && ems * 1.02 <= measure) return 1;
  const line = Math.max(4, measure - LOST);
  // Its own lines are about as long as each other; each takes one, or its length and the half a
  // line its last one leaves empty.
  const own = breaks + 1;
  const lines = breaks === 0 ? ems / line + 0.05 : own * Math.max(1, ems / own / line + 0.5);
  return Math.max(1, Math.ceil(lines));
}

/** A `textAmount` counts so many characters of a note and no more. */
const COUNTED = 600;

/** All the lines of a note whose words are here. */
const linesOfNote = (t: Extract<CardText, { kind: "note" }>, w: number, size: CardSize): number =>
  noteLines(t.amount, w, size) * Math.max(1, t.text.length / COUNTED);

type TextHeight = (amount: number, w: number) => number;
const heights = new Map<string, TextHeight>();

/**
 * The height of a note's card for a card size (`clear`: its bottom is kept free for a caption), as
 * the grid's `textHeight`. One function per answer, so the grid sees a change only when it is one.
 */
export function noteHeightOf(size: CardSize, clear: boolean): TextHeight {
  const key = `${size}:${clear}`;
  let of = heights.get(key);
  if (!of) {
    const t = TYPE[size];
    of = (amount, w) => {
      const line = isBigNote(amount) ? t.bigLine : t.line;
      const inset = t.y + (clear ? CLEAR : t.y);
      const most = Math.min(NOTE_LINES, Math.floor((w - inset) / line));
      // One word still gets a card, not a strip.
      return inset + Math.max(2, Math.min(most, noteLines(amount, w, size))) * line;
    };
    heights.set(key, of);
  }
  return of;
}

/**
 * A note's words in a card `h` high: the whole `lines` that fit under `used` others, and
 * the `fade` under them, in the card's bottom inset, where words past them go. A note that fits
 * ends above it, so only one that was thought shorter shows its next line fading.
 */
export function noteBox(
  h: number,
  clear: boolean,
  size: CardSize,
  big: boolean,
  used = 0,
): { lines: number; solid: number; height: number } {
  const t = TYPE[size];
  const line = big ? t.bigLine : t.line;
  const fits = Math.floor((h - t.y - (clear ? CLEAR : t.y)) / line) - used;
  const lines = Math.max(1, fits);
  // Over a caption the words stop 10 px sooner than the clear room does.
  return { lines, solid: lines * line, height: lines * line + (clear ? 10 : t.y) };
}

/** A next line shorter than this is one of a list's, which has no opening. */
const LIST_LINE = 40;

/**
 * What a note longer than its card opens with, set large, and what follows it: its title, else its
 * first line, which is all of one paragraph. A list is only what follows.
 */
export function openingOf(title: string, text: string): { lead: string; rest: string } {
  if (title) return { lead: title, rest: text };
  const [first = "", ...others] = text.split("\n");
  if (others[0] && others[0].length < LIST_LINE) return { lead: "", rest: text };
  return { lead: first, rest: others.join("\n").trimStart() };
}

// ------------------------------------------------------- a link and a file

const NARROW = /[ !'(),\-./:;I[\]fijlrt|]/;
/** Capitals, the widest letters, and what is not Latin, Greek, Cyrillic, Hebrew or Arabic. */
const WIDE = /[A-Z%@mw]|[\u0900-\u{10ffff}]/u;

/** About how wide `text` is set in one line of the interface's semibold, in ems. */
function widthOf(text: string): number {
  let ems = 0;
  for (const c of text) ems += NARROW.test(c) ? 0.33 : WIDE.test(c) ? 0.8 : 0.61;
  return ems;
}

/** About how many lines the pieces take in `width` ems; a line breaks only between two of them. */
function linesOf(pieces: readonly string[], width: number): number {
  let lines = 1;
  let at = 0;
  // A little less than the line, so an estimate errs toward one line too many.
  const measure = width * 0.94;
  for (const piece of pieces) {
    const w = widthOf(piece);
    // The space that ends a line hangs past it.
    if (at > 0 && at + widthOf(piece.trimEnd()) > measure) {
      lines++;
      at = 0;
    }
    at += w;
    // A piece longer than a line breaks anywhere.
    while (at > measure) {
      lines++;
      at -= measure;
    }
  }
  return lines;
}

/** Where words may break: after a space. */
const words = (text: string) => text.split(/(?<= )/);
/** Where an address may break: after its slashes and the marks that join its words. */
const joints = (part: string) => part.split(/(?<=[-_.…])/);
const addressPieces = (parts: readonly string[]) =>
  parts.flatMap((part, i) => (i > 0 ? ["/", ...joints(part)] : joints(part)));

/** A link's words: large when they fit so, else a step down. */
const BIG_LINES = 2;
const MID_LINES = 3;

/** Whether a link's words are set large in a card `w` px wide. */
export function isBigHead(pieces: readonly string[], w: number, size: CardSize): boolean {
  const t = TYPE[size];
  return linesOf(pieces, (w - 2 * t.x) / t.big) <= BIG_LINES;
}

/**
 * An address for a card `w` px wide: whole when it fits, else with the middle of its path, then of
 * its site, cut (`addressParts`), so its end is never lost to the clamp.
 */
export function addressFor(url: string, w: number, size: CardSize): string[] {
  const t = TYPE[size];
  const measure = (w - 2 * t.x) / t.mid;
  const parts = addressParts(url, Number.MAX_SAFE_INTEGER);
  const fits = (p: readonly string[]) => linesOf(addressPieces(p), measure) <= MID_LINES;
  if (fits(parts)) return parts;
  let max = Math.min(parts.join("/").length, Math.ceil((measure * MID_LINES) / 0.5));
  for (; max > 24; max -= 3) {
    const cut = addressParts(url, max);
    if (fits(cut)) return cut;
  }
  return addressParts(url, 24);
}

/** The most lines of a file's name. */
const NAME_LINES = 2;

/**
 * A file's name in a card `w` px wide: whole when it fits its lines, else cut in its middle, so
 * its extension stays. A character is then counted wide (7.5 px at 13 px), so a cut name never
 * needs the clamp too.
 */
export function nameFor(name: string, w: number, size: CardSize): string {
  const t = TYPE[size];
  const measure = (w - 2 * t.x) / t.name;
  if (linesOf(words(name), measure) <= NAME_LINES) return name;
  return middle(name, Math.max(8, Math.floor((measure * 13) / 7.5)) * NAME_LINES);
}

/** The least room between a file's extension and its name. */
const LEAD_GAP = 9;

/**
 * The height of a card with no picture and no text of its own to fit, the grid's
 * `plainHeight`: a file's extension, its name in two lines and its size, with the bottom kept
 * clear where the view shows captions. A link takes the same.
 */
export function plainHeight(size: CardSize, clear: boolean): number {
  const t = TYPE[size];
  const words = t.leadLine + LEAD_GAP + NAME_LINES * t.nameLine + 1 + t.metaLine;
  return t.y + words + (clear ? CLEAR : t.y);
}

/** An address part with a place to break after each mark that joins its words. */
function breakable(part: string): ReactElement[] {
  return joints(part).map((piece, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one fixed string.
    <Fragment key={i}>
      {i > 0 ? <wbr /> : null}
      {piece}
    </Fragment>
  ));
}

/** An address as type: the site in ink, the path quiet, broken after its slashes. */
export function Address({ parts }: { parts: readonly string[] }): ReactElement {
  const [site = "", ...path] = parts;
  return (
    <span dir="ltr">
      <b>{breakable(site)}</b>
      {path.map((part, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: an address's parts have a place and no name.
        <Fragment key={i}>
          /<wbr />
          <bdi>{breakable(part)}</bdi>
        </Fragment>
      ))}
    </span>
  );
}

interface WordsProps {
  t: CardText;
  size: CardSize;
  w: number;
  h: number;
  clear: boolean;
  missing: boolean;
}

/** The words of a card without a picture, in the card's type for its size. */
function Words(p: WordsProps): ReactElement {
  return (
    <div
      className="sq-card-words"
      data-kind={p.t.kind}
      data-clear={p.clear ? "" : undefined}
      style={styles[p.size]}
    >
      <Body {...p} />
    </div>
  );
}

function Body({ t, size, w, h, clear, missing }: WordsProps): ReactElement {
  if (t.kind === "note") {
    const big = isBigNote(t.amount);
    const box = noteBox(h, clear, size, big, t.title ? 1 : 0);
    if (linesOfNote(t, w, size) > box.lines + (t.title ? 1 : 0)) {
      const { lead, rest } = openingOf(t.title, t.text);
      return (
        <div
          className="sq-card-note"
          data-cut=""
          style={{ height: h - TYPE[size].y - (clear ? CLEAR - 10 : 0) }}
        >
          {lead ? (
            <div className="sq-card-note-lead" dir="auto">
              {lead}
            </div>
          ) : null}
          {rest ? (
            <div className="sq-card-note-rest" dir="auto">
              {rest}
            </div>
          ) : null}
        </div>
      );
    }
    const style = { maxHeight: box.height, "--sq-card-solid": px(box.solid) };
    return (
      <div className="sq-card-note" data-big={big ? "" : undefined}>
        {t.title ? (
          <div className="sq-card-note-title" dir="auto">
            {t.title}
          </div>
        ) : null}
        <div className="sq-card-note-text" dir="auto" style={style as CSSProperties}>
          {t.text}
        </div>
      </div>
    );
  }
  // A card with a height of its own (a video with no frame, a link whose picture failed) may be
  // shorter than its words: they give way, the extension first, and none is cut by its edge.
  const type = TYPE[size];
  const free = h - type.y - (clear ? CLEAR : type.y) - type.metaLine;
  const atMost = (lines: number, line: number) =>
    Math.max(1, Math.min(lines, Math.floor(free / line)));
  if (t.kind === "link") {
    const address = t.title ? [] : addressFor(t.url, w, size);
    const big = isBigHead(t.title ? words(t.title) : addressPieces(address), w, size);
    return (
      <>
        <div
          className="sq-card-head"
          dir={t.title ? "auto" : undefined}
          data-big={big ? "" : undefined}
          style={{
            WebkitLineClamp: big
              ? atMost(BIG_LINES, type.bigLine)
              : atMost(MID_LINES, type.midLine),
          }}
        >
          {t.title ? <b>{t.title}</b> : <Address parts={address} />}
        </div>
        <div className="sq-card-foot">
          <span>{t.foot}</span>
          <Icon icon={ArrowUpRight} size={14} />
        </div>
      </>
    );
  }
  const led = free >= type.leadLine + LEAD_GAP + type.nameLine + 1;
  const lines =
    led && free < type.leadLine + LEAD_GAP + NAME_LINES * type.nameLine ? 1 : NAME_LINES;
  return (
    <>
      {led ? <div className="sq-card-lead">{t.lead}</div> : null}
      <div
        className="sq-card-name"
        style={{ WebkitLineClamp: led ? lines : atMost(NAME_LINES, type.nameLine) }}
      >
        <bdi>{nameFor(t.name, w, size)}</bdi>
      </div>
      <div className="sq-card-foot">
        <span>{missing ? CARD_FILE_MISSING : t.meta}</span>
        {missing ? <Icon icon={FileQuestion} size={14} /> : null}
      </div>
    </>
  );
}

// ------------------------------------------------------------ a saved page

/** The foot's inset at its top and bottom, around a line of title and the site's. */
const FOOT_Y: Record<CardSize, number> = { small: 6, medium: 8, large: 10 };

export const tallness = (width: number, height: number): number =>
  Math.min(PAGE_TALL, Math.max(PAGE_LOW, height / width));
const pagePicture = (w: number, width: number, height: number): number =>
  Math.round(w * tallness(width, height));

export const PAGE_RULE = Object.fromEntries(
  (Object.keys(TYPE) as CardSize[]).map((size) => {
    const { nameLine, metaLine } = TYPE[size];
    return [size, { foot: 2 * FOOT_Y[size] + nameLine + metaLine, picture: pagePicture }];
  }),
) as Record<CardSize, PageRule>;

/** What the foot says: the title over the site, or the site over the rest of its address. */
function footWords(t: Extract<CardText, { kind: "link" }>): { name: string; site: string } {
  if (t.title) return { name: t.title, site: t.foot };
  const [site = "", ...path] = addressParts(t.url);
  return { name: site || t.foot, site: path.filter(Boolean).join("/") || "Link" };
}

/** The foot of a saved page: what it is called and whose it is, one line each. */
export function PageFoot({ item, size }: { item: Item; size: CardSize }): ReactElement | null {
  const t = cardText(item);
  if (t?.kind !== "link") return null;
  const { name, site } = footWords(t);
  const style = { ...styles[size], padding: `${FOOT_Y[size]}px ${TYPE[size].x}px` };
  return (
    <div className="sq-card-page-foot" style={style}>
      <div className="sq-card-page-name" dir="auto">
        {name}
      </div>
      <div className="sq-card-foot">
        <span>
          <bdi>{site}</bdi>
        </span>
        <Icon icon={ArrowUpRight} size={14} />
      </div>
    </div>
  );
}

const made: Record<CardSize, WeakMap<Item, GridWords | null>> = {
  small: new WeakMap(),
  medium: new WeakMap(),
  large: new WeakMap(),
};
const madeMissing: Record<CardSize, WeakMap<Item, GridWords | null>> = {
  small: new WeakMap(),
  medium: new WeakMap(),
  large: new WeakMap(),
};

const madeWaiting: Record<CardSize, WeakMap<Item, GridWords | null>> = {
  small: new WeakMap(),
  medium: new WeakMap(),
  large: new WeakMap(),
};

/** In a link's foot while its page is visited, or waits for its turn. */
export const GETTING_PICTURE = "Getting its picture…";

/**
 * The grid's words for a record at a card size: null for an image or a GIF. A save kept as a file
 * whose file is `missing` always shows its words, which say so: its card is plain. A link
 * that waits for its picture says that in place of its site.
 */
export function cardWordsOf(
  item: Item,
  size: CardSize,
  missing = false,
  waiting = false,
): GridWords | null {
  const gone = missing && keptAsFile(item);
  const cache = (gone ? madeMissing : waiting ? madeWaiting : made)[size];
  let words = cache.get(item);
  if (words === undefined) {
    const own = gone ? fileText(item) : cardText(item);
    const t = waiting && own?.kind === "link" ? { ...own, foot: GETTING_PICTURE } : own;
    words = t && {
      always: gone || t.kind === "note",
      render: (w, h, clear) => <Words t={t} size={size} w={w} h={h} clear={clear} missing={gone} />,
      foot: isPage(item) ? () => <PageFoot item={item} size={size} /> : undefined,
    };
    cache.set(item, words);
  }
  return words;
}
