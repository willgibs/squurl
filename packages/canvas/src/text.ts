/** Words on a board: the contract's three faces and four sizes, as CSS. */

import type { BoardFace, BoardNodeText, BoardTextSize } from "@squurl/api/types";
import type { Ink } from "./ink.ts";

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

/** Styles the element that holds the words. */
export function styleWords(el: HTMLElement, t: Omit<BoardNodeText, "text">): void {
  const { font, line, tracking } = SIZES[t.size];
  const s = el.style;
  s.font = `${t.bold ? 600 : 400} ${font}px/${line}px ${FACES[t.face]}`;
  s.letterSpacing = `${t.face === "mono" ? 0 : tracking}px`;
  s.textAlign = t.align;
  s.color = t.color ?? inkColor(null, t.muted);
}
