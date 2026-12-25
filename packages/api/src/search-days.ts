// The days a search asks for, reckoned in a person's own time zone, without Zod, so a client can
// use it without loading the schemas (`@squurl/api/search-days`): "this year" and "Mar 9 to 27" as
// the two bounds of `ItemFilter`. The Swift core reckons the same (SearchDays.swift), held by
// conformance/day-pairs.json. See the API README, "Kept searches".

/** A local calendar day: "YYYY-MM-DD". */
export type Day = string;

/** By what clock a day is worked out: now, and the person's time zone (the system's). */
export interface DayClock {
  now: Date;
  timeZone?: string;
}

/** Local days, `to` included; either end may be open. */
export interface DaySpan {
  from?: Day;
  to?: Day;
}

/** The ranges that go by today and move on with it (`SearchRange`). */
export const SEARCH_RANGES = [
  "today",
  "last_7_days",
  "last_30_days",
  "this_year",
  "before_this_year",
] as const;
export type SearchRangeName = (typeof SEARCH_RANGES)[number];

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
export function today(clock: DayClock): Day {
  return dayOfDate(new Date(wallClock(clock.now.getTime(), clock.timeZone)));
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

const HOUR = 3_600_000;
/**
 * The instant a local day starts, from the calendar (never by adding 24 hours). A day whose
 * midnight does not exist in the zone starts at its first local moment; one whose midnight
 * comes twice starts at the first.
 */
function dayStart(day: Day, timeZone: string | undefined): number {
  const [y, m, d] = dayParts(day);
  const wall = utcDay(y, m, d).getTime();
  let best = Number.POSITIVE_INFINITY;
  for (const probe of [wall - 36 * HOUR, wall, wall + 36 * HOUR]) {
    const offset = wallClock(probe, timeZone) - Math.floor(probe / 1000) * 1000;
    const t = wall - offset;
    if (wallClock(t, timeZone) >= wall && t < best) best = t;
  }
  return best;
}

type SpanEnds = { [K in keyof DaySpan]: DaySpan[K] | undefined };

/** The two ends in order: a `to` before the `from` is swapped with it. */
export function ordered({ from, to }: SpanEnds): DaySpan {
  if (from !== undefined && to !== undefined && to < from) return { from: to, to: from };
  return { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
}

/** The ends of what `isDay` admits. Nothing was added before the one or after the other. */
const FIRST_DAY: Day = "0001-01-01";
const LAST_DAY: Day = "9999-12-31";

/**
 * Local days as the core's bounds, `to` included: `addedAfter` is the instant `from` starts less
 * 1 ms (the contract's bound is strict), `addedBefore` the instant the day after `to` starts. The
 * first and the last day there is leave their end open: what lies past them is no timestamp.
 */
export function dayBounds(
  span: SpanEnds,
  timeZone: string | undefined,
): { addedAfter?: string; addedBefore?: string } {
  const { from, to } = ordered(span);
  const iso = (t: number) => new Date(t).toISOString();
  return {
    ...(from === undefined || from <= FIRST_DAY
      ? {}
      : { addedAfter: iso(dayStart(from, timeZone) - 1) }),
    ...(to === undefined || to >= LAST_DAY
      ? {}
      : { addedBefore: iso(dayStart(addDays(to, 1), timeZone)) }),
  };
}

/** A range's days, worked out from today. */
export function rangeDays(range: SearchRangeName, clock: DayClock): DaySpan {
  const day = today(clock);
  const [y] = dayParts(day);
  switch (range) {
    case "today":
      return { from: day };
    case "last_7_days":
      return { from: addDays(day, -6) };
    case "last_30_days":
      return { from: addDays(day, -29) };
    case "this_year":
      return { from: dayOf(y, 0, 1) };
    case "before_this_year":
      return { to: dayOf(y - 1, 11, 31) };
  }
}
