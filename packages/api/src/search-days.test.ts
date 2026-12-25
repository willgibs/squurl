// How a kept search's days are reckoned, held to the list the Swift core is held to as well.
import { expect, test } from "vitest";
import pairs from "../conformance/day-pairs.json" with { type: "json" };
import { dayBounds, isDay, rangeDays, type SearchRangeName } from "./search-days.ts";

type Bounds = { addedAfter?: string; addedBefore?: string };
const bounds = ({ addedAfter, addedBefore }: Bounds): Bounds => ({
  ...(addedAfter ? { addedAfter } : {}),
  ...(addedBefore ? { addedBefore } : {}),
});

test.each(pairs.ranges)("$range: $note ($timeZone)", (pair) => {
  const { range, now, timeZone } = pair;
  const days = rangeDays(range as SearchRangeName, { now: new Date(now), timeZone });
  expect(dayBounds(days, timeZone)).toEqual(bounds(pair));
});

test.each(
  pairs.days as ({ note: string; from?: string; to?: string; timeZone: string } & Bounds)[],
)("chosen days: $note ($timeZone)", (pair) => {
  expect(dayBounds({ from: pair.from, to: pair.to }, pair.timeZone)).toEqual(bounds(pair));
});

test("a day is one that is in the calendar", () => {
  expect(["2026-03-09", "2028-02-29", "0001-01-01"].map(isDay)).toEqual([true, true, true]);
  for (const s of ["2026-02-29", "2026-13-01", "2026-04-31", "0000-01-01", "2026-3-9", ""]) {
    expect(isDay(s), s).toBe(false);
  }
});
