// The caption of a card whose match came only from the text read in its picture, or from the words of
// a detail or of its description: the found word, marked, with what stands around it, cut to one line
// of the card. A screen reader hears "Text in the picture: “…”" with the whole snippet. The snippet
// is text from outside.

import { matchRanges, queryWords, type Reading } from "@squurl/api/text-search";
import type { FoundWords } from "@squurl/data";
import { cleanUntrustedText } from "@squurl/ui";

/** A run of the caption; `found` for what the search matched. */
export interface CaptionPart {
  text: string;
  found: boolean;
}

/** The snippet as shown: unsafe and invisible characters gone, one line, cut with "…". */
export function snippetText(snippet: string): string {
  // The core sends at most 120 code points; `captionParts` cuts it to the card.
  return cleanUntrustedText(snippet, 120);
}

/** The caption's whole sentence (also the card's accessible description), or null. */
export function pictureCaption(found: FoundWords): string | null {
  const { snippet, page, detail, describedBy } = found;
  const text = snippetText(snippet);
  const where = describedBy
    ? "Description"
    : detail
      ? "Detail"
      : page
        ? `Page ${pageNumber(page)}`
        : "Text in the picture";
  return text ? `${where}: “${text}”` : null;
}

export const pageNumber = (page: number): string => page.toLocaleString("en-US");

/** "rtl" when the first letter with a direction is written right to left. */
export function textDirection(text: string): "ltr" | "rtl" {
  const strong = /\p{L}/u.exec(text)?.[0] ?? "";
  return /[\p{sc=Arabic}\p{sc=Hebrew}\p{sc=Syriac}\p{sc=Thaana}\p{sc=Nko}\p{sc=Adlam}]/u.test(
    strong,
  )
    ? "rtl"
    : "ltr";
}

const graphemeSegmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
const wordSegmenter = new Intl.Segmenter("en", { granularity: "word" });

/**
 * The part of the snippet that fits one line: the first found word, then what stands on both
 * sides of it a word at a time, "…" where it is cut. The line always starts no later than the
 * found word, so a word wider than the line loses only its end. `fits` measures the parts as
 * they would be drawn.
 */
export function captionParts(
  snippet: string,
  search: string,
  fits: (parts: readonly CaptionPart[]) => boolean,
  reading?: Reading,
): CaptionPart[] {
  const text = snippetText(snippet);
  // Whole characters as a reader sees them: nothing is ever cut inside an emoji or an accent.
  const units: { at: number; text: string }[] = [];
  let points = 0;
  for (const { segment } of graphemeSegmenter.segment(text)) {
    units.push({ at: points, text: segment });
    points += Array.from(segment).length;
  }
  const ranges = matchRanges(queryWords(search) ?? [], text, reading);
  const found = units.map((u, i) => {
    const end = units[i + 1]?.at ?? points;
    return ranges.some((r) => r.start < end && r.end > u.at);
  });
  const show = (from: number, to: number, lead = from > 0, trail = to < units.length) => {
    const parts: CaptionPart[] = [];
    const push = (t: string, mark: boolean) => {
      const last = parts[parts.length - 1];
      if (last && last.found === mark) last.text += t;
      else if (t) parts.push({ text: t, found: mark });
    };
    let a = from;
    let b = to;
    // No space between an ellipsis and its word.
    while (lead && a < b && /^\s+$/u.test(units[a]?.text ?? "")) a++;
    while (trail && b > a && /^\s+$/u.test(units[b - 1]?.text ?? "")) b--;
    if (lead) push("…", false);
    for (let i = a; i < b; i++) push(units[i]?.text ?? "", found[i] ?? false);
    if (trail) push("…", false);
    return parts;
  };

  const whole = show(0, units.length);
  if (fits(whole)) return whole;

  // Without a place of its own (the words were cleaned away), the snippet starts the line.
  const first = found.indexOf(true);
  const start = Math.max(first, 0);
  let end = start;
  while (end < units.length && (first < 0 ? end === start : found[end])) end++;
  // The found word alone is too wide: the line's own ellipsis cuts its end.
  if (!fits(show(start, end))) return show(start, end, start > 0, false);

  // Where each word, space or sign starts, as positions in `units`.
  const edges = new Set([0, units.length]);
  for (const { index } of wordSegmenter.segment(text)) {
    const before = Array.from(text.slice(0, index)).length;
    const unit = units.findIndex((u) => u.at === before);
    if (unit >= 0) edges.add(unit);
  }
  const stops = [...edges].sort((x, y) => x - y);
  const wider = (from: number, to: number) => fits(show(from, to));
  let from = start;
  let to = end;
  let left = true;
  let right = true;
  while (left || right) {
    // The shorter side grows next, the one before the word first.
    if (left && (!right || start - from <= to - end)) {
      let next = [...stops].reverse().find((s) => s < from);
      // A space or a sign alone brings nothing: it comes with the word beyond it.
      while (next !== undefined && next > 0 && !hasWord(units, next, from)) {
        const at: number = next;
        next = [...stops].reverse().find((s) => s < at);
      }
      if (next !== undefined && wider(next, to)) from = next;
      else left = false;
    } else {
      let next = stops.find((s) => s > to);
      while (next !== undefined && next < units.length && !hasWord(units, to, next)) {
        const at: number = next;
        next = stops.find((s) => s > at);
      }
      if (next !== undefined && wider(from, next)) to = next;
      else right = false;
    }
  }
  // Room left after the last whole word takes the beginning of the next, if enough of it to read.
  let more = to;
  while (more < units.length && wider(from, more + 1)) more++;
  if (more - to > 3) to = more;
  return show(from, to);
}

function hasWord(units: readonly { text: string }[], from: number, to: number): boolean {
  return units.slice(from, to).some((u) => /[\p{L}\p{N}]/u.test(u.text));
}
