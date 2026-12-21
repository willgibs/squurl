// A save without a picture shows what it is (lane KC1): a note its own words, a link its title
// and site, a file or a frameless video its name and type, as quiet text on the card's ground;
// a save whose file is missing its name and that it is missing (lane CD1).
// Every outside text passes the shared cleaner first; the words are only ever text, never markup.
import type { Item, ItemKind } from "@squurl/api/types";
import { keptAsFile } from "@squurl/data";
import { cleanUntrustedText, Icon } from "@squurl/ui";
import { FileQuestion } from "lucide-react";
import type { CSSProperties, ReactElement } from "react";
import type { GridWords } from "../grid/index.ts";
import { middle, siteOf } from "./address.ts";
import { byteWords, kindWords } from "./details.ts";
import { cleanName, itemLabel, itemName } from "./labels.ts";
import { CARD_FILE_MISSING } from "./messages.ts";
import { KIND_ICONS } from "./ShellToolbar.tsx";
import type { CardSize } from "./views.ts";

/** What a card without a picture says, worked out once per record. */
export type CardText =
  | { kind: "note"; title: string; text: string }
  | { kind: "link"; glyph: ItemKind; title: string; site: string }
  | { kind: "file"; glyph: ItemKind; name: string; meta: string };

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
    return { kind: "note", title, text: text || title ? text : itemLabel(item) };
  }
  if (!FALLBACK.has(item.kind)) return null;
  if (item.kind === "url" || item.kind === "post") {
    const url = item.url ?? "";
    const title = itemName(item) || itemLabel(item);
    return { kind: "link", glyph: item.kind, title, site: url ? siteOf(url) : "" };
  }
  return fileText(item);
}

/** A save kept as a file, by its name, kind, type and size (a missing picture's card too). */
function fileText(item: Item): CardText {
  // Whole here (not `fileWords`, which cuts its end): the card cuts the middle, to its width.
  const name = itemName(item) || itemLabel(item);
  const meta = [kindWords(item), item.byteSize !== undefined ? byteWords(item.byteSize) : ""];
  return { kind: "file", glyph: item.kind, name, meta: meta.filter(Boolean).join(" · ") };
}

/** A card's name in one line: the title, else the address, else the file name, else the note. */
export function oneLine(t: CardText): string {
  if (t.kind === "note") return t.title || (t.text.split("\n", 1)[0] ?? "");
  return t.kind === "link" ? t.title : t.name;
}

const PAD = 10;
/** Room kept at a card's bottom for a caption or the missing mark: 10 + 28 + 10. */
const CLEAR = 48;
/** The glyph's row at a card's top, and the least room between it and the words at the foot. */
const GLYPH = 20;
const GLYPH_GAP = 8;
/** The gap over a meta line. */
const META_GAP = 4;

/**
 * A card's type by its size (lane LF2): the words 13 / 14 / 16 px at about 1.5 lines, the meta
 * line in the same ratio to them as the caption is to the body (12 to 13). Given to the words as
 * custom properties, so the lines counted here are the lines drawn.
 */
const TYPE: Record<CardSize, { size: number; line: number; meta: number; metaLine: number }> = {
  small: { size: 13, line: 20, meta: 12, metaLine: 16 },
  medium: { size: 14, line: 21, meta: 13, metaLine: 17 },
  large: { size: 16, line: 24, meta: 15, metaLine: 20 },
};
const typeStyle = (size: CardSize): CSSProperties => {
  const t = TYPE[size];
  return {
    "--sq-card-words-size": `${t.size}px`,
    "--sq-card-words-line": `${t.line}px`,
    "--sq-card-words-meta-size": `${t.meta}px`,
    "--sq-card-words-meta-line": `${t.metaLine}px`,
  } as CSSProperties;
};
/** A meta line and the gap over it. */
const metaOf = (size: CardSize): number => TYPE[size].metaLine + META_GAP;

/** Whole lines `line` px high that fit a card `h` high below `used` px of other words. */
export function linesFor(h: number, clear: boolean, used = 0, line = TYPE.small.line): number {
  return Math.max(1, Math.floor((h - PAD - (clear ? CLEAR : PAD) - used) / line));
}

/**
 * The least of a cut note's next line that shows under its whole lines, fading out, as a share of
 * a line (lane NS1): less, and the line's tops read as clipped rather than fading.
 */
const FADE_MIN = 0.7;

/**
 * A note's words in a card `h` high below `used` px of other words (lane NS1): the whole `lines`
 * that fit, and under them room, into the card's bottom inset, where words past them fade out. A
 * note that fits ends above that room, so only a note longer than its card shows its next line
 * fading, and none ends in an ellipsis. `height` is the words' box: the lines and that room.
 */
export function noteBox(
  h: number,
  clear: boolean,
  used = 0,
  line = TYPE.small.line,
): { lines: number; height: number } {
  const room = h - (clear ? CLEAR : PAD) - used;
  const lines = Math.max(1, Math.floor((room - Math.ceil(FADE_MIN * line)) / line));
  return { lines, height: lines * line + Math.max(0, Math.min(line, room - lines * line)) };
}

/**
 * A file name cut in its middle to about `lines` lines of a card `w` wide in `px` type: its
 * extension stays. A character is counted wide (7.5 px at 13 px), so a cut name never needs the
 * clamp too.
 */
export function nameFor(name: string, w: number, lines = 2, px = TYPE.small.size): string {
  return middle(name, Math.max(8, Math.floor((w - 2 * PAD) / ((7.5 * px) / 13))) * lines);
}

/** The name lines of a file's card at every size (lane LF2: Small has two, as Medium has). */
const NAME_LINES = 2;

/**
 * The height of a card with no picture to keep (lane CD1), the grid's `plainHeight`: its glyph,
 * its name and its line, and no more, with the bottom kept clear where the view shows captions.
 * Medium and Large keep a little more room between the glyph and the words than Small.
 */
export function plainHeight(size: CardSize, clear: boolean): number {
  const between = size === "small" ? GLYPH_GAP : GLYPH_GAP + 4;
  const words = NAME_LINES * TYPE[size].line + metaOf(size);
  return PAD + GLYPH + between + words + (clear ? CLEAR : PAD);
}

/** A link's title lines: as many as the card holds over its site, up to three (four at Large). */
function titleLines(size: CardSize, h: number, clear: boolean, site: boolean): number {
  const most = size === "large" ? 4 : 3;
  const used = GLYPH + GLYPH_GAP + (site ? metaOf(size) : 0);
  return Math.min(most, linesFor(h, clear, used, TYPE[size].line));
}

/**
 * The words of a card without a picture (lane CD1): a file, a link or a missing file stands its
 * glyph at the card's top and its words at its foot, so the card is composed at every size; a note
 * is its own words from the top.
 */
function Words({
  t,
  size,
  w,
  h,
  clear,
  missing,
}: {
  t: CardText;
  size: CardSize;
  w: number;
  h: number;
  clear: boolean;
  missing: boolean;
}): ReactElement {
  // The card's type for its size, around the words: a box of its own only to the inheritance.
  return (
    <div className="sq-card-words" style={typeStyle(size)}>
      <Body t={t} size={size} w={w} h={h} clear={clear} missing={missing} />
    </div>
  );
}

function Body({
  t,
  size,
  w,
  h,
  clear,
  missing,
}: {
  t: CardText;
  size: CardSize;
  w: number;
  h: number;
  clear: boolean;
  missing: boolean;
}): ReactElement {
  const line = TYPE[size].line;
  if (t.kind === "note") {
    const box = noteBox(h, clear, t.title ? line : 0, line);
    const style = { height: box.height, "--sq-card-words-solid": `${box.lines * line}px` };
    return (
      <>
        {t.title ? <div className="sq-card-words-title">{t.title}</div> : null}
        {t.text ? (
          <div
            className="sq-card-words-text"
            data-first={t.title ? undefined : ""}
            style={style as CSSProperties}
          >
            {t.text}
          </div>
        ) : null}
      </>
    );
  }
  const glyph = (
    <div className="sq-card-words-glyph">
      <Icon icon={missing ? FileQuestion : KIND_ICONS[t.glyph]} size={16} />
    </div>
  );
  if (t.kind === "link") {
    return (
      <>
        {glyph}
        <div className="sq-card-words-end">
          <div
            className="sq-card-words-title"
            data-lines="2"
            style={{ WebkitLineClamp: titleLines(size, h, clear, t.site !== "") }}
          >
            {t.title}
          </div>
          {t.site ? (
            <div className="sq-card-words-meta">
              <span>{t.site}</span>
            </div>
          ) : null}
        </div>
      </>
    );
  }
  const lines = NAME_LINES;
  const meta = missing ? CARD_FILE_MISSING : t.meta;
  return (
    <>
      {glyph}
      <div className="sq-card-words-end">
        <div className="sq-card-words-name" style={{ WebkitLineClamp: lines }}>
          {nameFor(t.name, w, lines, TYPE[size].size)}
        </div>
        {meta ? (
          <div className="sq-card-words-meta">
            <span>{meta}</span>
          </div>
        ) : null}
      </div>
    </>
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

/**
 * The grid's words for a record at a card size: null for an image or a GIF. A save kept as a file
 * whose file is `missing` always shows its words, which say so (lane CD1): its card is plain.
 */
export function cardWordsOf(item: Item, size: CardSize, missing = false): GridWords | null {
  const gone = missing && keptAsFile(item);
  const cache = (gone ? madeMissing : made)[size];
  let words = cache.get(item);
  if (words === undefined) {
    const t = gone ? fileText(item) : cardText(item);
    words = t && {
      always: gone || t.kind === "note",
      render: (w, h, clear) => <Words t={t} size={size} w={w} h={h} clear={clear} missing={gone} />,
    };
    cache.set(item, words);
  }
  return words;
}
