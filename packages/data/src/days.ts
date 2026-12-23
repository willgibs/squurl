// Calendar days in the person's time zone, as the search keeps, reads and writes them. Plain
// functions; the search's conditions and the calendar (calendar.ts) are both built on these.

/** A local calendar day as kept: "YYYY-MM-DD". */
export type Day = string;

/** The clock a query is worked out by: now, the person's time zone and locale (the system's). */
export interface SearchClock {
  now: Date;
  timeZone?: string;
  locale?: string;
}

/** The wall clock at an instant in the time zone, as if it were UTC, to the second. */
export function wallClock(t: number, timeZone: string | undefined): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(t));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = new Date(0);
  wall.setUTCFullYear(n("year"), n("month") - 1, n("day"));
  wall.setUTCHours(n("hour"), n("minute"), n("second"));
  return wall.getTime();
}

export const utcDay = (y: number, m: number, d: number): Date => {
  const t = new Date(0);
  t.setUTCFullYear(y, m, d);
  return t;
};

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

const dayOfDate = (t: Date): Day =>
  `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;

/** A day from its year, month (0 to 11) and day; out-of-range parts roll over. */
export const dayOf = (y: number, m: number, d: number): Day => dayOfDate(utcDay(y, m, d));

/** A day's year, month (0 to 11) and day of the month. */
export function dayParts(day: Day): [number, number, number] {
  const [y, m, d] = day.split("-").map(Number);
  return [y ?? 0, (m ?? 1) - 1, d ?? 1];
}

export function addDays(day: Day, n: number): Day {
  const [y, m, d] = dayParts(day);
  return dayOf(y, m, d + n);
}

/** Today in the clock's time zone. */
export function today(clock: SearchClock): Day {
  return dayOfDate(new Date(wallClock(clock.now.getTime(), clock.timeZone)));
}

export const format = (clock: SearchClock, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(clock.locale, { ...o, timeZone: "UTC" });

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

/** A kept day that names a real date ("2026-03-09"); a stored one is checked by it. */
export function isDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m !== null && validDay(Number(m[1]), Number(m[2]), Number(m[3])) === s;
}

export function validDay(y: number, m: number, d: number): Day | null {
  if (!(y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1)) return null;
  const day = dayOf(y, m - 1, d);
  return dayParts(day)[2] === d ? day : null;
}
