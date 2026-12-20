// When something happened, in the person's locale: shared by the agents and activity pages and
// by the shell's own words, which the first frame needs without those pages.

/**
 * When an app was last used, the way the boards write it: a time today ("21:42"), the weekday in
 * the last week ("Tuesday"), otherwise the date ("2 Nov").
 */
export function lastUsed(iso: string, now: number, timeZone?: string, locale?: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const tz = timeZone ? { timeZone } : {};
  const day = (t: number) =>
    new Intl.DateTimeFormat("en-CA", { ...tz, dateStyle: "short" }).format(t);
  if (day(at) === day(now)) return timeOfDay(at, timeZone, locale);
  if (now - at < 6 * 86_400_000 && at <= now) {
    return new Intl.DateTimeFormat(locale, { ...tz, weekday: "long" }).format(at);
  }
  return shortDate(iso, timeZone, locale);
}

/** A day and short month in the person's locale ("Nov 12", "12 Nov"), as `lastUsed` writes a date. */
export function shortDate(iso: string, timeZone?: string, locale?: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  return new Intl.DateTimeFormat(locale, {
    ...(timeZone ? { timeZone } : {}),
    day: "numeric",
    month: "short",
  }).format(at);
}

/** A time of day in the person's locale and hour cycle ("9:38 PM", "21:38"); tests pin a locale. */
export function timeOfDay(at: number, timeZone?: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    ...(timeZone ? { timeZone } : {}),
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}
