/** Words on a board: the contract's three faces and four sizes, as CSS. */

import type { BoardFace, BoardNodeText, BoardTextSize } from "@squurl/api/types";
import type { Ink, Inking } from "./ink.ts";

/** Font size, line height and tracking in the board's px (`BoardTextSize`). */
export const SIZES: Record<BoardTextSize, { font: number; line: number; tracking: number }> = {
  s: { font: 16, line: 23, tracking: 0 },
  m: { font: 24, line: 33, tracking: -0.1 },
  l: { font: 44, line: 50, tracking: -0.7 },
  xl: { font: 96, line: 100, tracking: -2.4 },
};

/** The width new words wrap at, by size: about 30 characters of small type, 8 of the largest. */
export const NEW_WIDTH: Record<BoardTextSize, number> = { s: 280, m: 360, l: 520, xl: 720 };

export const FACES: Record<BoardFace, string> = {
  sans: "var(--sq-font-ui)",
  serif: 'ui-serif, "New York", Georgia, serif',
  mono: 'var(--sq-font-mono, ui-monospace, "SF Mono", Menlo, monospace)',
};

/** The two inks of words on a picture or a color (ink.ts), the same in both appearances. */
const INKS = { light: "var(--sq-ref-grey-dark-text)", dark: "var(--sq-ref-grey-900)" };

/** The color of words without one of their own; `null` is the appearance's ink. */
export function inkColor(ink: Ink | null, muted: boolean): string {
  if (!ink) return muted ? "var(--sq-text-secondary)" : "var(--sq-text-primary)";
  return muted ? `color-mix(in srgb, ${INKS[ink]} 74%, transparent)` : INKS[ink];
}

/**
 * Writes `words` in their ink, and the soft shade behind them on a busy picture, only as far as the
 * picture goes. The shade is the words once more, in a layer of `holder` under them that nothing
 * reads aloud, finds or copies. `as` is the color for an ink, `at` where the words begin in their
 * box, `scale` the page's px to one of the ink's.
 */
export function writeInk(
  holder: HTMLElement,
  words: HTMLElement,
  { ink, parts, soft }: Inking,
  o: { as(ink: Ink | null): string; at?: number; scale?: number },
): void {
  const { as, at = 0, scale = 1 } = o;
  const whole = parts.length === 0;
  const s = words.style;
  words.toggleAttribute("data-split", !whole);
  s.color = whole ? as(ink) : "transparent";
  s.backgroundColor = whole ? "" : as(null);
  s.backgroundImage = parts
    .map((p) => as(p.ink))
    .map((c) => `linear-gradient(${c}, ${c})`)
    .join();
  s.backgroundPosition = parts.map((p) => `${(p.x + at) * scale}px ${p.y * scale}px`).join();
  s.backgroundSize = parts.map((p) => `${p.w * scale}px ${p.h * scale}px`).join();
  const [first] = soft;
  if (!first) {
    delete holder.dataset.shade;
    return;
  }
  // biome-ignore lint/performance/useDomNodeTextContent: line breaks being typed need rendered text
  holder.dataset.shade = words.isContentEditable ? words.innerText : (words.textContent ?? "");
  holder.dataset.shadeFor = first.ink ?? "";
  const edges = soft.map((p) => {
    const [x, y, w, h] = [p.x + at, p.y, p.w, p.h].map((v) => v * scale);
    return `M${x} ${y}h${w}v${h}h${-(w as number)}z`;
  });
  holder.style.setProperty("--sq-shade-to", `path("${edges.join("")}")`);
}

/** Back to the color the words have by their style. */
export function clearInk(holder: HTMLElement, words: HTMLElement): void {
  for (const mark of ["data-split", "data-settles"]) words.removeAttribute(mark);
  words.style.background = "";
  words.style.color = "";
  delete holder.dataset.shade;
}

/** Styles the element that holds the words. */
export function styleWords(el: HTMLElement, t: Omit<BoardNodeText, "text">): void {
  const { font, line, tracking } = SIZES[t.size];
  const s = el.style;
  s.font = `${t.bold ? 600 : 400} ${font}px/${line}px ${FACES[t.face]}`;
  s.letterSpacing = `${t.face === "mono" ? 0 : tracking}px`;
  s.textAlign = t.align;
  s.color = t.color ?? inkColor(null, t.muted);
}
