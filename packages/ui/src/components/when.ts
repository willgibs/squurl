// When something happened, by the person's clock: shared by the agents and activity pages and
// by the shell's own words, which the first frame needs without those pages.

import { dateLocale } from "@squurl/api/date-locale";

const formats = new Map<string, Intl.DateTimeFormat>();

/**
 * A formatter, kept until the page has been drawn: WebKit takes far longer to make one than to
 * use it, and a long activity list writes thousands of times. Not kept longer, so a time zone or
 * an hour cycle changed in System Settings shows with the next draw.
 */
function format(locale: string | undefined, options: Intl.DateTimeFormatOptions) {
  const written = locale ?? dateLocale();
  const key = JSON.stringify([written, options]);
  let made = formats.get(key);
  if (!made) {
    if (formats.size === 0) queueMicrotask(() => formats.clear());
    made = new Intl.DateTimeFormat(written, options);
    formats.set(key, made);
  }
  return made;
}

/**
 * When an app was last used, the way the boards write it: a time today ("21:42"), the weekday in
 * the last week ("Tuesday"), otherwise the date ("2 Nov").
 */
export function lastUsed(iso: string, now: number, timeZone?: string, locale?: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const tz = timeZone ? { timeZone } : {};
  const day = (t: number) => format("en-CA", { ...tz, dateStyle: "short" }).format(t);
  if (day(at) === day(now)) return timeOfDay(at, timeZone, locale);
  if (now - at < 6 * 86_400_000 && at <= now) {
    return format(locale, { ...tz, weekday: "long" }).format(at);
  }
  return shortDate(iso, timeZone, locale);
}

/** A day and a time: "Today, 9:38 PM", "Tuesday, 2:05 PM", "Nov 2, 9:12 AM". */
export function dayAndTime(iso: string, now: number, timeZone?: string, locale?: string): string {
  const day = lastUsed(iso, now, timeZone, locale);
  const at = timeOfDay(Date.parse(iso), timeZone, locale);
  return `${day === at ? "Today" : day}, ${at}`;
}

/** A day and short month in the person's locale ("Nov 12", "12 Nov"), as `lastUsed` writes a date. */
export function shortDate(iso: string, timeZone?: string, locale?: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  return format(locale, {
    ...(timeZone ? { timeZone } : {}),
    day: "numeric",
    month: "short",
  }).format(at);
}

/** A time of day in the person's locale and hour cycle ("9:38 PM", "21:38"); tests pin a locale. */
export function timeOfDay(at: number, timeZone?: string, locale?: string): string {
  return format(locale, {
    ...(timeZone ? { timeZone } : {}),
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}
