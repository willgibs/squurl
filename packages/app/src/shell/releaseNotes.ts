// About › What's new (round 13, R13-3 A; round 19, R19-2): the notes that come with the app, made
// from the one file the site's page and the update feed's notes are made from too. Bundled at
// build, so reading them needs no connection.
import { dateLocale } from "@squurl/api/date-locale";
import type { ReleaseNotesView } from "@squurl/ui";
import changes from "../../../../release/changes.json";

/** One entry of `release/changes.json`, newest first (lane SW2 fixed the shape). */
export interface ReleaseEntry {
  version: string;
  /** "YYYY-MM-DD", or null until the release. */
  date: string | null;
  changes: string[];
}

/** "Dec 1, 2026" in the person's locale, from "2026-12-01"; null for none or one unreadable. */
export function releaseDate(date: string | null, locale?: string): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const at = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(at)) return null;
  return new Intl.DateTimeFormat(locale ?? dateLocale(), {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(at);
}

/** The entries as the list shows them. */
export function releaseNotes(
  entries: readonly ReleaseEntry[],
  locale?: string,
): ReleaseNotesView[] {
  return entries.map((e) => ({
    version: e.version,
    date: releaseDate(e.date, locale),
    changes: e.changes,
  }));
}

export const RELEASE_ENTRIES: readonly ReleaseEntry[] = changes;
export const RELEASE_NOTES: readonly ReleaseNotesView[] = releaseNotes(RELEASE_ENTRIES);

/** The site's page of every version, at the entry for `version` (round 19: `/changes#v<version>`). */
export function allVersionsUrl(version: string | undefined): string {
  const base = "https://squurl.com/changes";
  return version && /^[0-9A-Za-z.-]{1,32}$/.test(version) ? `${base}#v${version}` : base;
}
