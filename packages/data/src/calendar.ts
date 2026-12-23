// What the date picker asks for: a typed date read by the locale's own form, and a month's days.
// Apart from conditions.ts, which the first screen loads and this is not part of.
import {
  type Day,
  dateOf,
  dayOf,
  dayParts,
  dayText,
  format,
  type SearchClock,
  SHORT,
  today,
  utcDay,
  validDay,
} from "./days.ts";

const NUMERIC: Intl.DateTimeFormatOptions = { month: "numeric", day: "numeric", year: "numeric" };

/** The sentence that replaces the picker's hint after a date that cannot be read. */
export function dateMistake(clock: SearchClock): string {
  return `Type a date like ${dayText(today(clock), clock)}.`;
}

/** The order of the month, day and year in one of the locale's forms. */
function orderOf(clock: SearchClock, o: Intl.DateTimeFormatOptions) {
  const parts = format(clock, o).formatToParts(utcDay(2026, 10, 23));
  return {
    order: parts.map((p) => p.type).filter((t) => t === "month" || t === "day" || t === "year"),
    separators: parts.filter((p) => p.type === "literal").map((p) => p.value.trim()),
  };
}

/** Spaces as a person types them; an invisible or control character is not one. */
const spaces = (s: string) => s.replace(/^[\p{Zs}\t]+|[\p{Zs}\t]+$/gu, "");

/**
 * A typed day (round 13): the form a field shows ("Mar 9, 2026"), the same without the year,
 * the locale's numeric form with or without the year ("3/9/2026", "3/9"; a two-digit year is
 * 20YY) and ISO "2026-03-09"; spaces at either end are ignored. Anything else is null.
 */
export function parseDay(text: string, clock: SearchClock): Day | null {
  const t = spaces(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) return validDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const year = (s: string | undefined) =>
    s === undefined ? dayParts(today(clock))[0] : s.length === 2 ? 2000 + Number(s) : Number(s);
  const tokens = t.match(/\p{L}+\.?|\d+/gu) ?? [];
  // Between the tokens only spaces, commas, dots, slashes and dashes.
  if (t.replace(/\p{L}+\.?|\d+/gu, "").replace(/[\p{Zs}\t,./-]/gu, "") !== "") return null;
  if (tokens.some((x) => /^\d+$/.test(x) && x.length > 4)) return null;
  const words = tokens.filter((x) => !/^\d/.test(x));
  if (words.length === 1) {
    const { order } = orderOf(clock, SHORT);
    const have = tokens.length === 3 ? order : order.filter((x) => x !== "year");
    if (tokens.length !== have.length) return null;
    // Between the parts, the form's own marks ("Mar 9, 2026": a space, then a comma).
    const shown = format(clock, tokens.length === 3 ? SHORT : { month: "short", day: "numeric" })
      .formatToParts(utcDay(2026, 10, 23))
      .filter((x, i, all) => x.type === "literal" && i > 0 && i < all.length - 1)
      .map((x) => x.value);
    const pieces = t.split(/\p{L}+\.?|\d+/u);
    if (pieces[0] !== "" || pieces.at(-1) !== "") return null;
    const gaps = pieces.slice(1, -1);
    if (gaps.some((g, i) => spaces(g) !== spaces(shown[i] ?? "") || (shown[i] && !g))) return null;
    const at = (type: string) => tokens[have.indexOf(type as never)];
    const name = (at("month") ?? "").replace(/\.$/, "").toLowerCase();
    const month = Array.from({ length: 12 }, (_, m) =>
      (
        format(clock, SHORT)
          .formatToParts(utcDay(2026, m, 15))
          .find((p) => p.type === "month")?.value ?? ""
      )
        .replace(/\.$/, "")
        .toLowerCase(),
    ).indexOf(name);
    const y = at("year");
    if (month < 0 || (y !== undefined && y.length !== 4 && y.length !== 2)) return null;
    if (!/^\d{1,2}$/.test(at("day") ?? "")) return null;
    return validDay(year(y), month + 1, Number(at("day")));
  }
  if (words.length > 0 || tokens.length < 2 || tokens.length > 3) return null;
  const { order, separators } = orderOf(clock, NUMERIC);
  const pieces = t.split(/\d+/);
  if (pieces[0] !== "" || pieces.at(-1) !== "") return null;
  const between = pieces.slice(1, -1);
  const sep = separators.find((s) => s !== "") ?? "/";
  if (between.some((s) => spaces(s) !== sep)) return null;
  const have = tokens.length === 3 ? order : order.filter((x) => x !== "year");
  const at = (type: string) => tokens[have.indexOf(type as never)];
  const y = at("year");
  if (y !== undefined && y.length !== 4 && y.length !== 2) return null;
  if ((at("month") ?? "").length > 2 || (at("day") ?? "").length > 2) return null;
  return validDay(year(y), Number(at("month")), Number(at("day")));
}

/** "March 2026": the month's title. */
export function monthTitle(y: number, m: number, clock: SearchClock): string {
  return format(clock, { month: "long", year: "numeric" }).format(utcDay(y, m, 1));
}

/** A day's full name for a screen reader: "Monday, March 9, 2026". */
export function dayName(day: Day, clock: SearchClock): string {
  return format(clock, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(dateOf(day));
}

/** The locale's first day of the week, 0 for Sunday (Sunday when the engine cannot say). */
export function firstWeekday(clock: SearchClock): number {
  try {
    const locale = new Intl.Locale(
      clock.locale ?? new Intl.DateTimeFormat().resolvedOptions().locale,
    ) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const info = locale.getWeekInfo?.() ?? locale.weekInfo;
    return info ? info.firstDay % 7 : 0;
  } catch {
    return 0;
  }
}

/** The weekday letters in the month's order: S M T W T F S in en-US. */
export function weekdayLetters(clock: SearchClock): string[] {
  const first = firstWeekday(clock);
  // 2026-03-01 is a Sunday.
  return Array.from({ length: 7 }, (_, i) =>
    format(clock, { weekday: "narrow" }).format(utcDay(2026, 2, 1 + ((first + i) % 7))),
  );
}

/** The month's days in weeks, null before the first day. */
export function monthDays(y: number, m: number, clock: SearchClock): (Day | null)[] {
  const start = (utcDay(y, m, 1).getUTCDay() - firstWeekday(clock) + 7) % 7;
  const count = dayParts(dayOf(y, m + 1, 0))[2];
  return [
    ...Array.from({ length: start }, () => null),
    ...Array.from({ length: count }, (_, i) => dayOf(y, m, i + 1)),
  ];
}
