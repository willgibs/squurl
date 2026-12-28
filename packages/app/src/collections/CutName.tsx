import type { ReactElement } from "react";
import { marked } from "../shell/marked.tsx";

const WITHIN = " / ";

/**
 * A name in a layout that cuts it, and whole in its tip. A deep folder's collection is called by its way
 * ("Logos / Old / 2019"), and those beside it begin alike: the way gives room first, down to "…" alone,
 * and only then the folder's own name (collections.css). `typed` is marked in it, as `marked` does.
 */
export function CutName({ name, typed = "" }: { name: string; typed?: string }): ReactElement {
  const at = name.lastIndexOf(WITHIN);
  if (at <= 0) return <>{marked(name, typed)}</>;
  const [way, own] = [name.slice(0, at), name.slice(at)];
  // What was typed lies in both: it is marked in one piece.
  const t = typed.trim().toLowerCase();
  const inOne = [way, own].some((part) => part.toLowerCase().includes(t));
  if (t && !inOne && name.toLowerCase().includes(t)) return <>{marked(name, typed)}</>;
  return (
    <span className="sq-cut-name" title={name} key={`${name} ${t}`} ref={watch}>
      <span className="sq-cut-name-way">
        <span>{marked(way, typed)}</span>
      </span>
      <span className="sq-cut-name-own">{marked(own, typed)}</span>
    </span>
  );
}

/** One for all of them, told before they are drawn: all are measured, then all are moved. */
let observer: ResizeObserver | undefined;
function watch(el: HTMLElement | null): (() => void) | undefined {
  if (!el || typeof ResizeObserver === "undefined") return;
  observer ??= new ResizeObserver((entries) => {
    const names = entries.map((e) => e.target as HTMLElement);
    const left = names.map(roomLeft);
    names.forEach((name, i) => {
      name.style.setProperty("--sq-cut-left", `${left[i]}px`);
    });
  });
  const by = observer;
  by.observe(el);
  return () => by.unobserve(el);
}

/** What a cut way leaves empty after its "…", as text is cut at a whole letter: up to a letter's width. */
function roomLeft(name: HTMLElement): number {
  const way = name.firstElementChild;
  const text = way?.firstElementChild;
  if (!way || !text) return 0;
  const box = way.getBoundingClientRect();
  const dots = dotsWidth(text);
  // On the second line, out of sight: "…" stands alone.
  if (text.getBoundingClientRect().top >= box.bottom - 1) return Math.max(0, box.width - dots);
  const widthTo = measure(text);
  const letters = text.textContent?.length ?? 0;
  if (widthTo(letters) <= box.width + 0.5) return 0;
  let [fits, not] = [0, letters];
  while (not - fits > 1) {
    const n = (fits + not) >> 1;
    if (widthTo(n) + dots <= box.width) fits = n;
    else not = n;
  }
  return Math.max(0, box.width - dots - widthTo(fits));
}

/** The width of an element's first `n` letters, some of which may be marked. */
function measure(el: Element): (n: number) => number {
  const range = document.createRange();
  range.selectNodeContents(el);
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walk.nextNode()) texts.push(walk.currentNode as Text);
  return (n) => {
    let rest = n;
    for (const text of texts) {
      if (rest <= text.length) {
        range.setEnd(text, rest);
        break;
      }
      rest -= text.length;
    }
    return range.getBoundingClientRect().width;
  };
}

const widths = new Map<string, number>();
function dotsWidth(el: Element): number {
  const { font } = getComputedStyle(el);
  let width = widths.get(font);
  if (width === undefined) {
    const context = document.createElement("canvas").getContext("2d");
    if (context) context.font = font;
    width = context?.measureText("…").width ?? 0;
    widths.set(font, width);
  }
  return width;
}
