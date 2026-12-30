// Chosen dates (round 13, board 1, A): the chip's words, the core's two bounds and typed days.
import { englishFor } from "@squurl/api/date-locale";
import { describe, expect, it } from "vitest";
import {
  dateMistake,
  dayName,
  monthDays,
  monthTitle,
  parseDay,
  weekdayLetters,
} from "./calendar.ts";
import {
  conditionName,
  conditionsFilter,
  type DateSpan,
  rangeBounds,
  sameCondition,
  spanBounds,
  spanTip,
  spanWords,
} from "./conditions.ts";
import type { SearchClock } from "./days.ts";

/** 9 March 2026, noon in New York, en-US: the board's own day. */
const clock: SearchClock = {
  now: new Date("2026-03-09T16:00:00.000Z"),
  timeZone: "America/New_York",
  locale: "en-US",
};
const words = (from?: string, to?: string) => spanWords(span(from, to), clock);
const tip = (from?: string, to?: string) => spanTip(span(from, to), clock);
const span = (from?: string, to?: string): DateSpan => ({
  ...(from ? { from } : {}),
  ...(to ? { to } : {}),
});
/** The contract's two strict bounds, as the core applies them. */
const holds = (
  b: { addedAfter?: string | undefined; addedBefore?: string | undefined },
  at: string,
) =>
  (b.addedAfter === undefined || Date.parse(at) > Date.parse(b.addedAfter)) &&
  (b.addedBefore === undefined || Date.parse(at) < Date.parse(b.addedBefore));

describe("the chip's words", () => {
  it("says each drawn case", () => {
    expect(words("2026-03-09", "2026-03-27")).toBe("Mar 9 – 27");
    expect(words("2026-03-09", "2026-04-17")).toBe("Mar 9 – Apr 17");
    expect(words("2026-03-09", "2026-03-09")).toBe("Mar 9");
    expect(words("2026-03-09")).toBe("Since Mar 9");
    expect(words(undefined, "2026-04-17")).toBe("Until Apr 17");
    expect(words("2025-11-03", "2026-02-02")).toBe("Nov 3, 2025 – Feb 2");
  });
  it("shows a year only when it is not this year, once when both ends share it", () => {
    expect(words("2025-03-09", "2025-03-27")).toBe("Mar 9 – 27, 2025");
    expect(words("2025-03-09", "2025-04-17")).toBe("Mar 9 – Apr 17, 2025");
    expect(words("2024-11-03", "2025-02-02")).toBe("Nov 3, 2024 – Feb 2, 2025");
    expect(words("2026-03-09", "2027-01-05")).toBe("Mar 9 – Jan 5, 2027");
    expect(words("2025-03-09")).toBe("Since Mar 9, 2025");
    expect(words(undefined, "2027-04-17")).toBe("Until Apr 17, 2027");
    expect(words("2025-03-09", "2025-03-09")).toBe("Mar 9, 2025");
  });
  it("swaps a To before the From", () => {
    expect(words("2026-03-27", "2026-03-09")).toBe("Mar 9 – 27");
    expect(spanBounds(span("2026-03-27", "2026-03-09"), clock)).toEqual(
      spanBounds(span("2026-03-09", "2026-03-27"), clock),
    );
  });
  it("writes every year in the tooltip", () => {
    expect(tip("2026-03-09", "2026-03-27")).toBe(
      "Added Mar 9 – 27, 2026. Click to change the dates.",
    );
    expect(tip("2026-03-09", "2026-04-17")).toBe(
      "Added Mar 9 – Apr 17, 2026. Click to change the dates.",
    );
    expect(tip("2025-11-03", "2026-02-02")).toBe(
      "Added Nov 3, 2025 – Feb 2, 2026. Click to change the dates.",
    );
    expect(tip("2026-03-09", "2026-03-09")).toBe("Added Mar 9, 2026. Click to change the dates.");
    expect(tip("2026-03-09")).toBe("Added since Mar 9, 2026. Click to change the dates.");
    expect(tip(undefined, "2026-04-17")).toBe(
      "Added until Apr 17, 2026. Click to change the dates.",
    );
  });
  it("names the condition by its days, and tells two spans apart", () => {
    const c = { type: "added", from: "2026-03-09", to: "2026-03-27" } as const;
    expect(conditionName(c, { tags: [], collections: [], kinds: [] }, clock)).toBe("Mar 9 – 27");
    expect(sameCondition(c, { ...c })).toBe(true);
    expect(sameCondition(c, { type: "added", from: "2026-03-09" })).toBe(false);
    expect(sameCondition(c, { type: "added", range: "today" })).toBe(false);
  });
});

describe("the core's bounds for chosen days", () => {
  it("takes in From's midnight and the whole of To, and nothing past it", () => {
    const b = spanBounds(span("2026-03-09", "2026-03-27"), clock);
    expect(b).toEqual({
      addedAfter: "2026-03-09T03:59:59.999Z",
      addedBefore: "2026-03-28T04:00:00.000Z",
    });
    expect(holds(b, "2026-03-09T04:00:00.000Z")).toBe(true);
    expect(holds(b, "2026-03-09T03:59:59.999Z")).toBe(false);
    expect(holds(b, "2026-03-28T03:59:59.999Z")).toBe(true);
    expect(holds(b, "2026-03-28T04:00:00.000Z")).toBe(false);
  });
  it("sends one bound for an open end", () => {
    expect(spanBounds(span("2026-03-09"), clock)).toEqual({
      addedAfter: "2026-03-09T03:59:59.999Z",
    });
    expect(spanBounds(span(undefined, "2026-04-17"), clock)).toEqual({
      addedBefore: "2026-04-18T04:00:00.000Z",
    });
    expect(conditionsFilter([{ type: "added", from: "2026-03-09" }], clock)).toEqual({
      addedAfter: "2026-03-09T03:59:59.999Z",
    });
  });
  it("counts whole days across the start and the end of summer time in New York", () => {
    // Summer time starts on 8 March 2026 and ends on 1 November 2026.
    const spring = spanBounds(span("2026-03-08", "2026-03-08"), clock);
    expect(spring).toEqual({
      addedAfter: "2026-03-08T04:59:59.999Z",
      addedBefore: "2026-03-09T04:00:00.000Z",
    });
    expect(holds(spring, "2026-03-08T00:00:00.000-05:00")).toBe(true);
    expect(holds(spring, "2026-03-07T23:59:59.999-05:00")).toBe(false);
    expect(holds(spring, "2026-03-08T23:59:59.999-04:00")).toBe(true);
    expect(holds(spring, "2026-03-09T00:00:00.000-04:00")).toBe(false);
    const autumn = spanBounds(span("2026-11-01", "2026-11-01"), clock);
    expect(autumn).toEqual({
      addedAfter: "2026-11-01T03:59:59.999Z",
      addedBefore: "2026-11-02T05:00:00.000Z",
    });
    expect(holds(autumn, "2026-11-01T00:00:00.000-04:00")).toBe(true);
    expect(holds(autumn, "2026-10-31T23:59:59.999-04:00")).toBe(false);
    expect(holds(autumn, "2026-11-01T23:59:59.999-05:00")).toBe(true);
    expect(holds(autumn, "2026-11-02T00:00:00.000-05:00")).toBe(false);
  });
  it("runs across a year's end", () => {
    const b = spanBounds(span("2025-12-31", "2026-01-01"), clock);
    expect(b).toEqual({
      addedAfter: "2025-12-31T04:59:59.999Z",
      addedBefore: "2026-01-02T05:00:00.000Z",
    });
    expect(holds(b, "2025-12-31T00:00:00.000-05:00")).toBe(true);
    expect(holds(b, "2026-01-02T00:00:00.000-05:00")).toBe(false);
  });
  it("starts a day whose midnight does not exist at its first moment", () => {
    // Santiago's clocks went from 00:00 to 01:00 on 7 September 2025.
    const b = spanBounds(span("2025-09-07"), { timeZone: "America/Santiago" });
    expect(b).toEqual({ addedAfter: "2025-09-07T03:59:59.999Z" });
  });
  it("means the same days after the time zone changed", () => {
    const tokyo = spanBounds(span("2026-03-09"), { timeZone: "Asia/Tokyo" });
    expect(tokyo).toEqual({ addedAfter: "2026-03-08T14:59:59.999Z" });
  });
  it("takes in an item added at exactly midnight for a preset", () => {
    const b = rangeBounds("today", clock);
    expect(holds(b, "2026-03-09T04:00:00.000Z")).toBe(true);
    expect(holds(b, "2026-03-09T03:59:59.999Z")).toBe(false);
    const before = rangeBounds("beforeThisYear", clock);
    expect(holds(before, "2025-12-31T23:59:59.999-05:00")).toBe(true);
    expect(holds(before, "2026-01-01T05:00:00.000Z")).toBe(false);
  });
});

describe("typed days", () => {
  it("reads the field's form, without the year, the numeric form and ISO", () => {
    for (const text of [
      "Mar 9, 2026",
      "mar 9, 2026",
      "  Mar 9, 2026 ",
      "\tMar  9 ,  2026\u00a0",
      " 3 / 9 ",
      "Mar 9",
      "3/9/2026",
      "3/9/26",
      "03/09/2026",
      "3/9",
      "2026-03-09",
    ])
      expect(parseDay(text, clock), text).toBe("2026-03-09");
    expect(parseDay("Dec 31, 2027", clock)).toBe("2027-12-31");
  });
  it("reads nothing else", () => {
    for (const text of [
      "",
      "March 9, 2026",
      "9 Mar 2026",
      "Mar 32",
      "Feb 29, 2026",
      "13/9/2026",
      "3-9-2026",
      "3/9/202",
      "2026-3-9",
      "2026-02-30",
      "yesterday",
      "Mar 9, 2026 noon",
      "3/9/2026/1",
      "\u202EMar 9",
      "Mar-9-2026",
      "Mar/9/2026",
      "Mar 9 2026",
      "Mar9, 2026",
      "Mar 9,, 2026",
      "3 / 9 /",
      "\u0000Mar 9",
      "Mar\u00009, 2026",
      "\ufeffMar 9, 2026",
      "Mar\u200b 9, 2026",
      "Mar 9\u2066, 2026",
      "３/９/２０２６",
      "٣/٩/٢٠٢٦",
      "Mar 𝟗, 2026",
      "Маr 9, 2026",
      "3/9".repeat(1667),
      "Mar 9, ".padEnd(5000, "2"),
      "   ",
    ])
      expect(parseDay(text, clock), text).toBeNull();
  });
  it("reads what people type where the day or the year comes first", () => {
    const by = (locale: string) => (text: string) =>
      parseDay(text, { ...clock, locale: englishFor(locale) });
    for (const locale of ["de-DE", "pt-BR", "en-GB"])
      for (const text of ["9/3/2026", "9.3.2026", "9 Mar 2026", "2026-03-09"])
        expect(by(locale)(text), `${locale}: ${text}`).toBe("2026-03-09");
    for (const text of ["2026/3/9", "2026.3.9", "2026-3-9", "Mar 9, 2026"])
      expect(by("ja-JP")(text), text).toBe("2026-03-09");
    expect(by("de-DE")("9.3/2026")).toBeNull();
    expect(by("en-US")("9.3.2026")).toBeNull();
    for (const text of ["9 Sep 2026", "9 Sept 2026"])
      expect(by("en-GB")(text), text).toBe("2026-09-09");
  });

  it("says what to type after a mistake", () => {
    expect(dateMistake(clock)).toBe("Type a date like Mar 9, 2026.");
  });
});

describe("the month", () => {
  it("is titled and laid out by the locale", () => {
    expect(monthTitle(2026, 2, clock)).toBe("March 2026");
    expect(weekdayLetters(clock)).toEqual(["S", "M", "T", "W", "T", "F", "S"]);
    const days = monthDays(2026, 2, clock);
    expect(days[0]).toBe("2026-03-01");
    expect(days).toHaveLength(31);
    expect(monthDays(2026, 3, clock).slice(0, 4)).toEqual([null, null, null, "2026-04-01"]);
    expect(dayName("2026-03-09", clock)).toBe("Monday, March 9, 2026");
  });
  it("starts the week on the locale's first day", () => {
    const de = { ...clock, locale: "de-DE" };
    expect(monthDays(2026, 2, de).indexOf("2026-03-01")).toBe(6);
  });
});
