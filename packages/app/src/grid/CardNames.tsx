// What a picture is, without opening it: its title, and where it is from, in one line at the card's
// foot, once the pointer has rested on it, or the keys have. Only a picture needs it: a card without
// one, and a saved page, say their own words, and a picture with neither title nor source has
// nothing to say.
//
// It listens on the page and draws into the card by itself: pointing at a card draws no grid.
import type { Item } from "@squurl/api/types";
import { tileOf } from "@squurl/data";
import { useEffect } from "react";
import { readable } from "../alive.ts";
import type { Grid } from "../collections/cardMenu.ts";
import { cleanName } from "../shell/labels.ts";
import { plural } from "../shell/messages.ts";
import { siteWords } from "../shell/source.ts";
import { drawGround } from "./nameGround.ts";

/** How long the pointer rests on a card before it says what it is, and how long the keys do. */
const REST_MS = 500;
const KEYS_REST_MS = 150;
/** Moved further than this in that time, it is only passing. */
const PASSING_PX = 48;
/** With less room than this for its words, or less picture over them, a card says nothing. */
const LEAST_ROOM = 120;
const LEAST_HEIGHT = 96;
/** A title that is cut keeps so much of the line, or the site makes way for it. */
const LEAST_TITLE = 120;

const CARD = ".sq-shell-grid .sq-grid-card[data-idx]";
/** Says its own words, or something stands where the line would. */
const TAKEN =
  "[data-words], [data-page], [data-missing], :has(> .sq-card-source:not(.sq-grid-caption))";

/** A stack's says what it holds, in the same places: how many screenshots, and the app they show. */
const stackName = (count: number, item: Item) => ({
  title: plural(count, "screenshot"),
  from: siteWords(item),
});

/** A picture's title and where it is from; null when it has neither. */
export function nameOf(item: Item): { title: string; from: string } | null {
  const title = cleanName(item.title) || cleanName(item.sourceTitle);
  const from = siteWords(item);
  return title || from ? { title, from: from === title ? "" : from } : null;
}

type Line = HTMLElement | null;

const span = (className: string, text: string): HTMLSpanElement => {
  const el = document.createElement("span");
  el.className = className;
  el.textContent = text;
  return el;
};

/** `on`: the grid shows pictures of the library (the Trash says other things of them). */
export function CardNames({ grid, on }: { grid: Grid; on: boolean }): null {
  useEffect(() => {
    if (!on) return;
    /** The card that is to say its name to the pointer, and the one that is to say it to the keys. */
    const said: Record<"pointer" | "keys", HTMLElement | null> = { pointer: null, keys: null };
    const say = (who: keyof typeof said, card: HTMLElement | null) => {
      const was = said[who];
      if (was === card) return;
      said[who] = card;
      if (was && was !== said.keys && was !== said.pointer) hush(was);
      if (!card) return;
      void lineOf(card).then((line) => {
        if (said[who] !== card || !line || !card.isConnected) return;
        if (card.querySelector(":scope > .sq-grid-name:not([data-gone])")) return;
        hush(card, 0);
        const picture = card.querySelector(":scope > img");
        if (picture) picture.after(line);
        else card.prepend(line);
        const [title, from] = line.querySelectorAll("span");
        if (
          title &&
          from &&
          title.scrollWidth > title.clientWidth &&
          title.clientWidth < LEAST_TITLE
        )
          from.remove();
      });
    };
    const lineOf = async (card: HTMLElement): Promise<Line> => {
      const ctl = grid.current?.controller;
      const idx = Number(card.dataset.idx);
      const item = ctl?.record(idx);
      const count = ctl?.rows.idsAt(idx).length ?? 1;
      const says = (of: Item) => (count > 1 ? stackName(count, of) : nameOf(of));
      const name = item && !card.matches(TAKEN) ? says(item) : null;
      const size = { w: card.offsetWidth, h: card.offsetHeight };
      const room = size.w - 24 - (card.dataset.plays ? 16 : 0);
      if (!item || !name || room < LEAST_ROOM || size.h < LEAST_HEIGHT) return null;
      const color = card.style.backgroundColor || "#3a3a3c";
      // A picture with a clear ground stands on its tile, which is what lies at the card's foot.
      const still = card.querySelector<HTMLImageElement>(":scope > img")?.currentSrc;
      const img = still && tileOf(item.color) === undefined ? await readable(still) : null;
      const line = span("sq-grid-name", "");
      line.setAttribute("aria-hidden", "true");
      const ground = document.createElement("canvas");
      line.dataset.ink = drawGround(ground, size, color, img);
      line.append(ground);
      if (name.title) line.append(span("sq-grid-name-title", name.title));
      if (name.from) line.append(span("sq-grid-name-from", name.from));
      return line;
    };
    const hush = (card: HTMLElement, ms = 160) => {
      for (const line of card.querySelectorAll<HTMLElement>(":scope > .sq-grid-name")) {
        line.dataset.gone = "";
        if (ms === 0) line.remove();
        else setTimeout(() => line.remove(), ms);
      }
    };

    const at = { x: Number.NaN, y: Number.NaN };
    let over: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rest = (card: HTMLElement) => {
      clearTimeout(timer);
      const from = { ...at };
      timer = setTimeout(() => {
        if (Math.hypot(at.x - from.x, at.y - from.y) > PASSING_PX) rest(card);
        else if (card.contains(document.elementFromPoint(at.x, at.y))) say("pointer", card);
      }, REST_MS);
    };
    const leave = () => {
      over = null;
      clearTimeout(timer);
      say("pointer", null);
    };
    const onMove = (e: PointerEvent) => {
      // The page moved under the pointer, which itself did not: nothing has been pointed at.
      if (e.clientX === at.x && e.clientY === at.y) return;
      at.x = e.clientX;
      at.y = e.clientY;
      if (e.pointerType === "touch") return;
      if (e.buttons !== 0) return leave();
      const card = e.target instanceof Element ? e.target.closest<HTMLElement>(CARD) : null;
      if (card === over) return;
      leave();
      over = card;
      if (card) rest(card);
    };
    // Only for one who goes by the keys: a press on a card puts the focus there too.
    let byKeys = false;
    let settles: ReturnType<typeof setTimeout> | undefined;
    const onFocus = () => {
      const a = document.activeElement;
      const card = byKeys && a?.matches(CARD) ? (a as HTMLElement) : null;
      if (card === said.keys) return;
      clearTimeout(settles);
      say("keys", null);
      // With an arrow held down the cards only pass.
      if (card) settles = setTimeout(() => say("keys", card), KEYS_REST_MS);
    };
    const onPress = () => {
      byKeys = false;
      leave();
      onFocus();
    };
    const onKey = (e: KeyboardEvent) => {
      byKeys ||= !["Meta", "Control", "Alt", "Shift"].includes(e.key);
    };
    const heard = new AbortController();
    const quiet = { capture: true, passive: true, signal: heard.signal };
    document.addEventListener("pointermove", onMove, quiet);
    document.addEventListener("pointerdown", onPress, quiet);
    document.addEventListener("keydown", onKey, quiet);
    document.addEventListener("contextmenu", leave, quiet);
    document.addEventListener("scroll", leave, quiet);
    document.addEventListener("pointerout", (e) => e.relatedTarget === null && leave(), quiet);
    window.addEventListener("blur", leave, quiet);
    document.addEventListener("focusin", onFocus, quiet);
    document.addEventListener("focusout", onFocus, quiet);
    return () => {
      heard.abort();
      leave();
      clearTimeout(settles);
      say("keys", null);
    };
  }, [grid, on]);
  return null;
}
