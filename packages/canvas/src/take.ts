/** The caption under a picture that says what it is on the board for (`BoardTake`). */

import {
  isNotThis,
  TAKE_BETWEEN,
  TAKE_GAP,
  TAKE_LEAST,
  takeLead,
  takeRoom,
} from "@squurl/api/board-take";
import type { BoardTake } from "@squurl/api/types";
import type { BoardNode, Box } from "./model.ts";
import { div, svg } from "./stage.ts";

/** The size of its type, in the board's px (canvas.css). */
export const TAKE_FONT = 13;

/**
 * Where a caption runs, in the board's px; null for a thing without one. As high as a layout keeps
 * room for, since nothing here asks the page how high it came out.
 */
export function takeBox(n: BoardNode): Box | null {
  const { itemId, take } = n.item ?? {};
  if (!itemId || !take) return null;
  const h = takeRoom(take, n.w) - TAKE_GAP;
  return { x: n.x, y: n.y + n.h + TAKE_GAP, w: Math.max(n.w, TAKE_LEAST), h };
}

/** The caption's element. A screen reader has it in its picture's name. */
export function writeTake(take: BoardTake): HTMLElement {
  const el = div("sq-take");
  el.setAttribute("aria-hidden", "true");
  const line = div("sq-take__line");
  const lead = takeLead(take);
  if (isNotThis(take)) el.dataset.not = "";
  line.append(lead);
  if (take.words) {
    const own = document.createElement("span");
    own.className = "sq-take__own";
    own.textContent = (lead ? TAKE_BETWEEN : "") + take.words;
    line.append(own);
  }
  el.append(line);
  if (isNotThis(take)) el.append(notMark());
  return el;
}

/**
 * How far the plate behind a caption goes: to its own edge, or to where the busy picture under it
 * ends. `soft` is in the caption's px; the plate reaches 8 px past the words, and 4 above them.
 */
export function plateTo(soft: readonly Box[], { w, h }: Box): string {
  const parts = soft.map((p) => {
    const x = p.x <= 0 ? 0 : p.x + 8;
    const y = p.y <= 0 ? 0 : p.y + 4;
    const right = p.x + p.w >= w ? w + 16 : p.x + p.w + 8;
    const bottom = p.y + p.h >= h ? h + 8 : p.y + p.h + 4;
    return `M${x} ${y}H${right}V${bottom}H${x}z`;
  });
  return `path("${parts.join("")}")`;
}

/** A disc with a bar cut out of it. */
function notMark(): SVGSVGElement {
  const mark = svg("svg", "sq-take__mark");
  mark.setAttribute("viewBox", "0 0 13 13");
  const path = svg("path");
  path.setAttribute("fill-rule", "evenodd");
  path.setAttribute(
    "d",
    "M6.5 0a6.5 6.5 0 1 1 0 13a6.5 6.5 0 0 1 0-13zM3.9 5.6a.9.9 0 0 0 0 1.8h5.2a.9.9 0 0 0 0-1.8z",
  );
  mark.append(path);
  return mark;
}
