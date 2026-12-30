import { afterEach, describe, expect, it, vi } from "vitest";
import { dateLocale, englishFor, weekStart } from "./date-locale.ts";

const AT = Date.UTC(2026, 10, 13, 15, 5);
const written = (locale: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...o, timeZone: "UTC" }).format(AT).replace(/\s/gu, " ");

afterEach(() => vi.unstubAllGlobals());

describe("the English a date is written in", () => {
  it.each([
    ["en-US", "Nov 13, 2026 at 3:05 PM", "11/13/2026", 0],
    ["en-GB", "13 Nov 2026 at 15:05", "13/11/2026", 1],
    ["de-DE", "13 Nov 2026 at 15:05", "13/11/2026", 1],
    ["pt-BR", "13 Nov 2026 at 15:05", "13/11/2026", 0],
    ["ja-JP", "Nov 13, 2026 at 15:05", "2026-11-13", 0],
    ["ar-EG", "13 Nov 2026 at 3:05 pm", "13/11/2026", 6],
    ["th-TH", "13 Nov 2026 at 15:05", "13/11/2026", 0],
  ])("%s", (own, medium, numeric, week) => {
    const english = englishFor(own);
    // An engine joins a day and a time with "at" or with a comma.
    expect(
      written(english, { dateStyle: "medium", timeStyle: "short" }).replace(/, (?=\d+:)/, " at "),
    ).toBe(medium);
    expect(written(english, { year: "numeric", month: "2-digit", day: "2-digit" })).toBe(numeric);
    expect(written(english, { weekday: "long" })).toBe("Friday");
    expect(weekStart(english)).toBe(week);
  });

  it("writes for an American as American English does", () => {
    for (const o of [
      { dateStyle: "medium", timeStyle: "short" },
      { hour: "numeric", minute: "2-digit" },
      { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
    ] as const)
      expect(written(englishFor("en-US"), o)).toBe(written("en-US", o));
  });

  it("is the one the Mac app tells, while it tells one", () => {
    const dataset: Record<string, string> = { dates: "en-GB-u-ca-gregory-fw-sat-hc-h12-nu-latn" };
    vi.stubGlobal("document", { documentElement: { dataset } });
    expect(dateLocale()).toBe(dataset["dates"]);
    expect(weekStart(dateLocale())).toBe(6);
    delete dataset["dates"];
    expect(dateLocale()).toBe(englishFor());
  });
});
