// What is said of another library before it is opened.
import { dateLocale } from "@squurl/api/date-locale";
import type { LibraryPlace, PlaceAboutResult } from "@squurl/api/types";
import { cleanUntrustedText, timeOfDay } from "@squurl/ui";
import { fromMissing, libraryName, whereabouts } from "./words.ts";

export interface AnotherWords {
  title: string;
  /** A copy and the library it is a copy of: which is which has to be seen, not worked out. */
  two: readonly { name: string; when: string | null; where: string }[];
  text: string;
  /** What is in the window was changed after the one that is asked about. */
  isOlder: boolean;
}

/** "today at 9:30 AM", else "on October 3", with its year when that is another. */
function changedOn(
  iso: string,
  now: number,
  withTime: boolean,
  timeZone?: string,
  locale?: string,
): string {
  const at = Date.parse(iso);
  const time = timeOfDay(at, timeZone, locale);
  const [then, today] = [dayOf(at, timeZone), dayOf(now, timeZone)];
  if (then === today) return `today at ${time}`;
  const date = new Intl.DateTimeFormat(locale ?? dateLocale(), {
    ...(timeZone ? { timeZone } : {}),
    ...(then.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
    month: "long",
    day: "numeric",
  }).format(at);
  return withTime ? `on ${date} at ${time}` : `on ${date}`;
}

const dayOf = (at: number, timeZone?: string): string =>
  new Intl.DateTimeFormat("en-CA", {
    ...(timeZone ? { timeZone } : {}),
    dateStyle: "short",
  }).format(at);

const upper = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** `place`: the library that is in the window, or that is missing. */
export function anotherWords(
  about: PlaceAboutResult,
  place: LibraryPlace,
  now: number,
  timeZone?: string,
  locale?: string,
): AnotherWords {
  const { changedAt, currentChangedAt, copy } = about;
  // Two dates of one day are told apart by their time.
  const isOneDay =
    changedAt !== undefined &&
    currentChangedAt !== undefined &&
    dayOf(Date.parse(changedAt), timeZone) === dayOf(Date.parse(currentChangedAt), timeZone);
  const changed = (iso: string | undefined): string | null =>
    iso === undefined ? null : `last changed ${changedOn(iso, now, isOneDay, timeZone, locale)}`;
  const when = changed(changedAt);
  const isHere = place.state === "open" || place.state === "failed";
  const isOlder =
    changedAt !== undefined &&
    currentChangedAt !== undefined &&
    Date.parse(changedAt) < Date.parse(currentChangedAt);
  const itself = `It is ${whereabouts(about)}${when ? `, ${when}` : ""}.`;
  const back = "Settings › General leads back to it.";
  if (copy && isHere) {
    return {
      title: "Open this copy of your library?",
      two: [
        { name: "This copy", when: when && upper(when), where: upper(whereabouts(about)) },
        {
          name: "Your library",
          when: upper(changed(currentChangedAt) ?? "") || null,
          where: upper(whereabouts(place)),
        },
      ],
      text: about.currentRemembered ? `Your library stays where it is, and ${back}` : "",
      isOlder,
    };
  }
  const name = libraryName(about.displayPath, 60);
  const title = copy
    ? // Its own place is empty: this is the library itself, as far as anybody can tell.
      place.state === "not_there"
      ? "Open your library here?"
      : "Open this copy of your library?"
    : `Open ${name}?`;
  let rest = "";
  if (about.currentRemembered) {
    const current = libraryName(place.displayPath, 60);
    rest = isHere
      ? ` ${current}${place.state === "open" ? ", which is open now," : ""} stays where it is, and ${back}`
      : ` ${fromMissing(place)}`;
  }
  return { title, two: [], text: cleanUntrustedText(itself, 2000) + rest, isOlder };
}
