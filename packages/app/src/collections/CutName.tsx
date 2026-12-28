import type { ReactElement } from "react";
import { marked } from "../shell/marked.tsx";

const WITHIN = " / ";

/** So few letters are not cut any shorter: "…" would take the room of most of them. */
const FEW = 4;

/** A stretch of a name: one that gives room, down to "…" alone, or one that stays. */
interface Piece {
  text: string;
  /** When: what lies beside the word that was typed goes last. */
  cut?: "first" | "last";
}

/**
 * A name in a layout that cuts it, and whole in its tip. A deep folder's collection is called by its way
 * ("Logos / Old / 2019"), and those beside it begin alike: the way gives room first, down to "…" alone,
 * and only then the folder's own name (collections.css). `typed` is marked in it, as `marked` does, and
 * is seen wherever it lies: what is around it gives room before it does.
 */
export function CutName({ name, typed = "" }: { name: string; typed?: string }): ReactElement {
  const at = name.lastIndexOf(WITHIN);
  if (at <= 0) return <>{marked(name, typed)}</>;
  const t = typed.trim();
  const from = t ? name.toLowerCase().indexOf(t.toLowerCase()) : -1;
  const pieces = from < 0 ? [] : around(name, from, from + t.length);
  return (
    <span
      className="sq-cut-name"
      title={name}
      key={`${name} ${t}`}
      ref={watch}
      data-typed={from >= 0 || undefined}
    >
      {from < 0 ? (
        <>
          <Way>{name.slice(0, at)}</Way>
          <span className="sq-cut-name-own">{name.slice(at)}</span>
        </>
      ) : (
        pieces.map(({ text, cut }, i) =>
          cut ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: another name or word is another element.
            <Way key={i} last={cut === "last"}>
              {text}
            </Way>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: as above.
            <span key={i} className="sq-cut-name-own">
              {i === matchIn(pieces, from) ? marked(text, typed) : text}
            </span>
          ),
        )
      )}
    </span>
  );
}

const Way = ({ children, last }: { children: string; last?: boolean }): ReactElement => (
  <span className="sq-cut-name-way" data-last={last || undefined}>
    <span>{children}</span>
  </span>
);

/**
 * The name in pieces around what was typed, which lies at `from` to `to`: the folders before and after
 * the one it is found in, and the letters of that one beside it, each give room by themselves.
 */
function around(name: string, from: number, to: number): Piece[] {
  const before = name.lastIndexOf(WITHIN, from);
  const start = before < 0 ? 0 : before + WITHIN.length;
  const after = name.indexOf(WITHIN, to);
  const end = after < 0 ? name.length : after;
  const own = name.lastIndexOf(WITHIN);
  const cuts: [number, number, Piece["cut"]][] = [
    [0, Math.max(0, before), "first"],
    [start, from, "last"],
    [to, end, "last"],
    [end + WITHIN.length, own, "first"],
  ];
  const pieces: Piece[] = [];
  let at = 0;
  const add = (until: number, cut?: Piece["cut"]) => {
    if (until > at) pieces.push({ text: name.slice(at, until), ...(cut && { cut }) });
    at = Math.max(at, until);
  };
  for (const [a, b, when] of cuts) {
    if (a < at || b - a <= FEW) continue;
    add(a);
    add(b, when);
  }
  if (own >= to) add(own);
  add(name.length);
  return pieces;
}

/** Which piece begins at or before that letter, and ends after it. */
function matchIn(pieces: readonly Piece[], letter: number): number {
  let at = 0;
  return pieces.findIndex(({ text }) => {
    at += text.length;
    return at > letter;
  });
}

/** One for all of them, told before they are drawn: all are measured, then all are moved. */
let observer: ResizeObserver | undefined;
function watch(el: HTMLElement | null): (() => void) | undefined {
  if (!el || typeof ResizeObserver === "undefined") return;
  observer ??= new ResizeObserver((entries) => {
    const names = entries.map((e) => [...e.target.children] as HTMLElement[]);
    const cuts = names.map((all) => all.map((el) => (el.matches(WAY) ? cutOf(el) : null)));
    names.forEach((all, n) => {
      let left = 0;
      all.forEach((el, i) => {
        el.style.setProperty("--sq-cut-left", `${left}px`);
        const cut = cuts[n]?.[i];
        if (!cut) return;
        left += cut.left;
        const { most } = cut;
        // Its own place stays as wide as all of it, or it could not grow again; and what the words leave
        // of it is not for the "…" that stands alone.
        el.style.width = most === undefined ? "" : `${cut.whole}px`;
        el.toggleAttribute("data-less", most !== undefined);
        (el.firstElementChild as HTMLElement).style.maxWidth =
          most === undefined ? "" : `${most}px`;
      });
    });
  });
  const by = observer;
  by.observe(el);
  return () => by.unobserve(el);
}
const WAY = ".sq-cut-name-way";
/** The least room for the words of a way, in their size: about four letters (collections.css). */
const WORDS = 3.1;

interface Cut {
  /** What it leaves empty after its "…", as text is cut at a whole letter: up to a letter's width. */
  left: number;
  /** Its width uncut, and the most it is to take where its last folder would be cut to a letter or so. */
  whole: number;
  most?: number;
}

function cutOf(way: HTMLElement): Cut {
  const text = way.firstElementChild;
  const none = { left: 0, whole: 0 };
  if (!text) return none;
  const box = way.getBoundingClientRect();
  const widthOf = measure(text);
  const dots = widthOf("…");
  const words = text.textContent ?? "";
  const widthTo = (n: number) => widthOf(words.slice(0, n));
  const whole = widthTo(words.length);
  if (whole <= box.width + 0.5) return none;
  // Less than what collections.css asks for the words: they are on the second line, out of sight, and "…"
  // stands alone.
  if (box.width < WORDS * Number.parseFloat(getComputedStyle(text).fontSize) - 0.02)
    return { ...none, left: Math.max(0, box.width - dots) };
  let [fits, not] = [0, words.length];
  while (not - fits > 1) {
    const n = (fits + not) >> 1;
    if (widthTo(n) + dots <= box.width) fits = n;
    else not = n;
  }
  // "Logos / R…" says no more than "Logos / …".
  const folder = words.slice(0, fits).lastIndexOf(WITHIN) + WITHIN.length;
  const isScrap = folder > WITHIN.length && fits > folder && fits - folder < FEW;
  const width = widthTo(isScrap ? folder : fits) + dots;
  return {
    left: Math.max(0, box.width - width),
    whole: Math.ceil(whole) + 1,
    ...(isScrap && { most: width + 0.5 }),
  };
}

let pen: CanvasRenderingContext2D | null | undefined;
/**
 * How wide words are in an element's letters. Asked of a canvas: of text that is cut, WebKit gives a
 * range's width only up to the cut, and in whole points.
 */
function measure(el: Element): (words: string) => number {
  const { font, letterSpacing } = getComputedStyle(el);
  const space = Number.parseFloat(letterSpacing) || 0;
  pen ??= document.createElement("canvas").getContext("2d");
  if (pen && pen.font !== font) pen.font = font;
  return (words) => (pen?.measureText(words).width ?? 0) + space * words.length;
}
