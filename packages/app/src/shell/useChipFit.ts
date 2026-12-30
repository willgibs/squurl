// How many chips the search field has room for. It widens when its chips need it (or its list is
// open); chips that still do not fit collapse into "+N" from the last backwards, and the words keep
// their room.
import { type RefObject, useEffect, useLayoutEffect, useState } from "react";
import { onResize } from "../resize.ts";

/** The typed words keep at least this much of the field. */
const WORDS_LEAST = 96;
const PLUS_GUESS = 44;
/**
 * The offer's room as the word Keep and as its sign, with the gap before it. It is held there or not,
 * so that the chips stand still as it comes and as it is taken.
 */
const KEEP_ROOM = { word: 54, sign: 32 };

export interface ChipFit {
  /** How many chips show. */
  shown: number;
  wide: boolean;
  /** How the offer to keep the search shows. */
  keep: "word" | "sign" | "none";
}

export function useChipFit(
  field: RefObject<HTMLElement | null>,
  input: RefObject<HTMLInputElement | null>,
  { listed, keeps }: { listed: boolean; keeps: boolean },
): ChipFit {
  const [fit, setFit] = useState<ChipFit>({
    shown: Number.POSITIVE_INFINITY,
    wide: false,
    keep: "word",
  });
  const [, setSize] = useState(0);
  useEffect(() => {
    const el = field.current;
    if (el) return onResize([el], () => setSize(el.clientWidth));
  }, [field]);
  // Measured after every render.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    const style = getComputedStyle(el);
    const gap = Number.parseFloat(style.columnGap) || 0;
    const pad = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
    let fixed = pad;
    const chips: number[] = [];
    let plus = PLUS_GUESS;
    for (const child of el.children) {
      const w = (child as HTMLElement).offsetWidth;
      if (child === input.current || child.matches(".sq-shell-search-keep")) continue;
      if (child.matches("[data-collapsible], .sq-shell-kind-chip")) chips.push(w);
      else if (child.matches(".sq-shell-search-chip-more")) plus = w;
      else fixed += w + gap;
    }
    const rest = Number.parseFloat(style.getPropertyValue("--sq-search-width")) || 420;
    const need =
      fixed + (keeps ? KEEP_ROOM.word : 0) + chips.reduce((s, w) => s + w + gap, 0) + WORDS_LEAST;
    const wide = listed || (chips.length > 0 && need > rest);
    const room = el.clientWidth - fixed - WORDS_LEAST;
    const used = (k: number) =>
      chips.slice(0, k).reduce((s, w) => s + w + gap, 0) + (k < chips.length ? plus + gap : 0);
    const fitting = (px: number) => {
      let k = chips.length;
      while (k > 0 && used(k) > px) k--;
      return k;
    };
    // What is searched for comes before the offer to keep it, which takes no chip's place: it is the
    // word where there is room beside them, else the sign, else only in the menus and on its key.
    const shown = fitting(room);
    const fits = (as: "word" | "sign") => fitting(room - KEEP_ROOM[as]) === shown;
    const keep = !keeps || fits("word") ? "word" : fits("sign") ? "sign" : "none";
    if (shown !== fit.shown || wide !== fit.wide || keep !== fit.keep)
      setFit({ shown, wide, keep });
  });
  return fit;
}
