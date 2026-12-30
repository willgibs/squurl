// Calendar days in the person's time zone, as the search keeps, reads and writes them. Plain
// functions; the search's conditions and the calendar (calendar.ts) are both built on these. How a
// day is reckoned is the contract's (`@squurl/api/search-days`); how one is written is here.
import { dateLocale } from "@squurl/api/date-locale";
import { type Day, dayParts, utcDay } from "@squurl/api/search-days";

export {
  addDays,
  type Day,
  dayOf,
  dayParts,
  isDay,
  today,
  utcDay,
  validDay,
} from "@squurl/api/search-days";

/** The clock a query is worked out by: now, the person's time zone and locale (the system's). */
export interface SearchClock {
  now: Date;
  timeZone?: string;
  locale?: string;
}

export const format = (clock: SearchClock, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(clock.locale ?? dateLocale(), { ...o, timeZone: "UTC" });

export const SHORT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
};

export const dateOf = (day: Day) => utcDay(...dayParts(day));

/**
 * A day as a field shows it ("Mar 9, 2026"); without the year ("Mar 9"); or, with `dayOnly`,
 * without the month ("27", "27, 2025") for the second end of a range within one month.
 */
export function dayText(day: Day, clock: SearchClock, year = true, dayOnly = false): string {
  const parts = format(clock, year ? SHORT : { month: "short", day: "numeric" }).formatToParts(
    dateOf(day),
  );
  if (dayOnly) {
    const i = parts.findIndex((p) => p.type === "month");
    if (parts[i + 1]?.type === "literal") parts.splice(i, 2);
    else if (i > 0 && parts[i - 1]?.type === "literal") parts.splice(i - 1, 2);
    else parts.splice(i, 1);
  }
  return parts
    .map((p) => p.value)
    .join("")
    .trim();
}
