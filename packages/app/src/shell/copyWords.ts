// What is said of the copy a damaged library can be opened with: when it was made, and what came
// into the library after it.
import { dateLocale } from "@squurl/api/date-locale";
import { timeOfDay } from "@squurl/ui";
import type { LibraryCopy } from "../host.ts";
import { plural } from "./messages.ts";
import type { OfferedCopy } from "./States.tsx";

/**
 * When a copy was made, in a sentence and on a button: "today at 9:30 AM" and "Today, 9:30 AM", else
 * "Dec 7, 9:30 AM" for both, with its year when that is another. Null when there is no time to read.
 */
export function madeAt(
  iso: string,
  now: number,
  timeZone?: string,
  locale?: string,
): { said: string; shown: string } | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const zone = timeZone ? { timeZone } : {};
  const day = new Intl.DateTimeFormat("en-CA", { ...zone, dateStyle: "short" });
  const [then, today] = [day.format(at), day.format(now)];
  if (then === today) {
    const time = timeOfDay(at, timeZone, locale);
    return { said: `today at ${time}`, shown: `Today, ${time}` };
  }
  const date = new Intl.DateTimeFormat(locale ?? dateLocale(), {
    ...zone,
    ...(then.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
  return { said: date, shown: date };
}

/** What came into the library after the copy, and where its files lie; nothing where that is not known. */
function addedSince(since: LibraryCopy["since"]): string {
  if (!since) return "";
  const { added, files, folder = "originals" } = since;
  if (added < 1) return " Nothing was added since.";
  const lead = ` ${plural(added, "item")} ${added === 1 ? "was" : "were"} added since`;
  if (files < 1) return `${lead}.`;
  const whose =
    files < added
      ? `the ${files === 1 ? "file" : "files"} of ${files.toLocaleString("en-US")}`
      : added === 1
        ? "its file"
        : "their files";
  return `${lead}; ${whose} ${files === 1 ? "is" : "are"} in the library’s folder, under ${folder}.`;
}

/** The copy as the page offers it. */
export function offeredCopy(
  copy: LibraryCopy,
  onOpen: () => Promise<void>,
  now = Date.now(),
  timeZone?: string,
  locale?: string,
): OfferedCopy | null {
  const made = madeAt(copy.date, now, timeZone, locale);
  if (!made) return null;
  return {
    when: made.said,
    label: `Open the Copy from ${made.shown}`,
    text: `The copy from ${made.said} can be opened.${addedSince(copy.since)}`,
    onOpen,
  };
}
