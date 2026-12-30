// What is said of the daily copies of the library: in Settings, and in the note once they fail.
import { dateLocale } from "@squurl/api/date-locale";
import type { BackupFailure, BackupState } from "@squurl/api/types";
import { lastUsed, timeOfDay } from "@squurl/ui";
import { byteWords } from "./details.ts";

export const BACKUPS_FAIL = "Backups are not working";

const COPIED =
  "Collections, tags, notes and boards are copied once a day, into the library’s folder. Pictures and other files are not.";

/** From this age on a day and a month could be those of this year, so the year is said too. */
const SAY_YEAR_MS = 300 * 86_400_000;

/**
 * "today at 9:14 AM", else the day: "Monday", "Dec 15", "Dec 15, 2025". Null when there is no time
 * to read.
 */
function when(iso: string | undefined, now: number, timeZone?: string, locale?: string) {
  if (!iso) return null;
  const said = lastUsed(iso, now, timeZone, locale);
  if (!said) return null;
  const at = Date.parse(iso);
  if (now - at > SAY_YEAR_MS) {
    const zone = timeZone ? { timeZone } : {};
    return new Intl.DateTimeFormat(locale ?? dateLocale(), { ...zone, dateStyle: "medium" }).format(
      at,
    );
  }
  return said === timeOfDay(at, timeZone, locale) ? `today at ${said}` : said;
}

/** Room to make, to the next whole MB, so that it is enough; and never cut from its unit. */
const room = (bytes: number) => byteWords(Math.ceil(bytes / 1e6) * 1e6).replace(" ", "\u00a0");

/** Why there is no newer copy, and what can be done about it where something can. */
function why({ reason, bytesNeeded }: BackupFailure, before: boolean): string {
  switch (reason) {
    case "no_room":
      return bytesNeeded === undefined
        ? "The library’s disk is too full for another."
        : `The library’s disk is too full: the next one needs ${room(bytesNeeded)} free.`;
    case "no_access":
      return "The library’s “snapshots” folder cannot be written to.";
    case "failed":
      return before ? "Every try since has failed." : "Every try so far has failed.";
  }
}

/** Finder shows the library as one file: how to reach the folder in it. In Settings, where there is
 * room for it, and Show in Finder beside the library's place. */
const TO_THE_FOLDER =
  " To check its permissions, choose Show Package Contents on the library in Finder.";

/** How old the newest copy is. */
const age = (last: string | null) =>
  last ? `The last backup was made ${last}.` : "No backup has been made yet.";

/** The note's two sentences: how old the newest copy is, and why there is no newer one. */
export function backupNoteLines(
  { lastAt, failing }: BackupState,
  now: number,
  timeZone?: string,
  locale?: string,
): [string, string] | null {
  if (!failing) return null;
  const last = when(lastAt, now, timeZone, locale);
  return [age(last), why(failing, last !== null)];
}

/**
 * The Backups row in Settings: what is copied and when it last was, or why it no longer is. Without
 * a state (the core did not say) it promises nothing about the last one.
 */
export function backupLine(
  state: BackupState | undefined,
  now: number,
  timeZone?: string,
  locale?: string,
): string {
  if (!state) return COPIED;
  const failing = backupNoteLines(state, now, timeZone, locale);
  if (failing) {
    const help = state.failing?.reason === "no_access" ? TO_THE_FOLDER : "";
    return `${failing.join(" ")}${help} Squurl tries again every hour.`;
  }
  return `${COPIED} ${age(when(state.lastAt, now, timeZone, locale))}`;
}
