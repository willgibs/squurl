// A save without a picture shows what it is (lane KC1): a note its own words, a link its title
// and site, a file or a frameless video its name and type, as quiet text on the card's ground.
// Every outside text passes the shared cleaner first; the words are only ever text, never markup.
import type { Item, ItemKind } from "@squurl/api/types";
import { cleanUntrustedText, Icon } from "@squurl/ui";
import type { ReactElement } from "react";
import type { GridWords } from "../grid/index.ts";
import { middle, shortAddress, siteOf } from "./address.ts";
import { byteWords, kindWords } from "./details.ts";
import { cleanName, itemLabel } from "./labels.ts";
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
/** Longer than any name the schema allows (255), so a name is never cut at its end. */
const FILE_NAME_MAX = 1000;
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
    const title = cleanName(item.title) || (url ? shortAddress(url) : "") || itemLabel(item);
    return { kind: "link", glyph: item.kind, title, site: url ? siteOf(url) : "" };
  }
  // Whole here (not `fileWords`, which cuts its end): the card cuts the middle, to its width.
  const name = cleanName(item.fileName, FILE_NAME_MAX) || cleanName(item.title) || itemLabel(item);
  const meta = [kindWords(item), item.byteSize !== undefined ? byteWords(item.byteSize) : ""];
  return { kind: "file", glyph: item.kind, name, meta: meta.filter(Boolean).join(" · ") };
}

/** The one line of a Small card: the title, else the address, else the file name, else the note. */
export function oneLine(t: CardText): string {
  if (t.kind === "note") return t.title || (t.text.split("\n", 1)[0] ?? "");
  return t.kind === "link" ? t.title : t.name;
}

const PAD = 10;
/** Room kept at a card's bottom for a caption or the missing mark: 10 + 28 + 10. */
const CLEAR = 48;
const LINE = 20;
/** A body character's width, on the wide side, so a name cut to fit never needs the clamp too. */
const CHAR_W = 7.5;

/** Whole body lines that fit a card `h` high below `used` px of other words. */
export function linesFor(h: number, clear: boolean, used = 0): number {
  return Math.max(1, Math.floor((h - PAD - (clear ? CLEAR : PAD) - used) / LINE));
}

/** A file name cut in its middle to about `lines` lines of a card `w` wide: its extension stays. */
export function nameFor(name: string, w: number, lines = 2): string {
  return middle(name, Math.max(8, Math.floor((w - 2 * PAD) / CHAR_W)) * lines);
}

/** The Small row's glyph, its gap and the tick's clear at the row's end. */
const SMALL_GLYPH = 16 + 6 + 16;

function Words({
  t,
  size,
  w,
  h,
  clear,
}: {
  t: CardText;
  size: CardSize;
  w: number;
  h: number;
  clear: boolean;
}): ReactElement {
  if (size === "small") {
    return (
      <div className="sq-card-words-row">
        <Icon icon={KIND_ICONS[t.kind === "note" ? "note" : t.glyph]} size={16} />
        {/* A file keeps its extension here too: its middle is cut to the one line. */}
        <span>{t.kind === "file" ? nameFor(t.name, w - SMALL_GLYPH, 1) : oneLine(t)}</span>
      </div>
    );
  }
  if (t.kind === "note") {
    const lines = linesFor(h, clear, t.title ? LINE : 0);
    return (
      <>
        {t.title ? <div className="sq-card-words-title">{t.title}</div> : null}
        {t.text ? (
          <div
            className="sq-card-words-text"
            data-first={t.title ? undefined : ""}
            style={{ WebkitLineClamp: lines }}
          >
            {t.text}
          </div>
        ) : null}
      </>
    );
  }
  if (t.kind === "link") {
    return (
      <>
        <div className="sq-card-words-title" data-lines="2">
          {t.title}
        </div>
        {t.site ? (
          <div className="sq-card-words-meta">
            <Icon icon={KIND_ICONS[t.glyph]} size={12} />
            <span>{t.site}</span>
          </div>
        ) : null}
      </>
    );
  }
  return (
    <>
      <div className="sq-card-words-glyph">
        <Icon icon={KIND_ICONS[t.glyph]} size={16} />
      </div>
      <div className="sq-card-words-name">{nameFor(t.name, w)}</div>
      {t.meta ? (
        <div className="sq-card-words-meta">
          <span>{t.meta}</span>
        </div>
      ) : null}
    </>
  );
}

const made: Record<CardSize, WeakMap<Item, GridWords | null>> = {
  small: new WeakMap(),
  medium: new WeakMap(),
  large: new WeakMap(),
};

/** The grid's words for a record at a card size: null for an image or a GIF. */
export function cardWordsOf(item: Item, size: CardSize): GridWords | null {
  const cache = made[size];
  let words = cache.get(item);
  if (words === undefined) {
    const t = cardText(item);
    words = t && {
      always: t.kind === "note",
      render: (w, h, clear) => <Words t={t} size={size} w={w} h={h} clear={clear} />,
    };
    cache.set(item, words);
  }
  return words;
}
