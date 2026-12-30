// A description in words: who wrote it and when, and where a search's words stand in it. What an
// agent wrote is text from outside, so it is cleaned before it is shown.
import { dateLocale } from "@squurl/api/date-locale";
import { matchRanges, queryWords } from "@squurl/api/text-search";
import type { ItemDescription } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";
import type { CaptionPart } from "./matchCaption.ts";
import { appCalled } from "./messages.ts";

const DAY = 86_400_000;
/** Up to so many days ago is said as that, and then the day itself. */
const DAYS_SAID = 14;

/** The words as they are shown, or "" where nothing of them can be. */
export const describedWords = (d: ItemDescription): string => cleanUntrustedText(d.words, 1000);

/** The words in runs, the ones a search asked for marked. */
export function foundInWords(words: string, search: string): CaptionPart[] {
  const points = Array.from(words);
  const parts: CaptionPart[] = [];
  const push = (from: number, to: number, found: boolean) => {
    if (to > from) parts.push({ text: points.slice(from, to).join(""), found });
  };
  let at = 0;
  for (const { start, end } of matchRanges(queryWords(search) ?? [], words, "description")) {
    push(at, start, false);
    push(start, end, true);
    at = end;
  }
  push(at, points.length, false);
  return parts;
}

/** "By Claude Code, 2 days ago", by the days of the calendar. */
export function writtenLine(d: ItemDescription, now: number): string {
  const who =
    d.origin === "user"
      ? "By you"
      : d.origin === "auto"
        ? "By this Mac"
        : d.origin === "sender"
          ? "By the sender"
          : `By ${appCalled(d.madeBy.clientName ?? "")}`;
  return `${who}, ${writtenOn(new Date(d.writtenAt), new Date(now))}`;
}

function writtenOn(at: Date, now: Date): string {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(at)) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days <= DAYS_SAID) return `${days} days ago`;
  const sameYear = at.getFullYear() === now.getFullYear();
  return at.toLocaleDateString(dateLocale(), {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
