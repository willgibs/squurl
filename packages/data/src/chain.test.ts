import type { CollectionID, ItemID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  ago,
  awayDays,
  type Before,
  type Candidate,
  countWord,
  daysBetween,
  endTitle,
  follow,
  type LineFacts,
  lineOf,
  namedLine,
  oldOn,
  oldUntil,
  sameDateBefore,
  setSize,
  tomorrowLine,
  weekOf,
  youngLine,
} from "./chain.ts";

const [A, B] = ["col_a", "col_b"] as unknown as [CollectionID, CollectionID];
const clock = { now: new Date("2026-12-21T12:00:00Z"), timeZone: "UTC", locale: "en-US" };
const id = (s: string) => s as ItemID;
const c = (
  name: string,
  distance: number,
  added = "2025-06-01",
  ...collectionIds: CollectionID[]
): Candidate => ({ id: id(name), distance, added, collectionIds });
const before = (over: Partial<Before> = {}): Before => ({
  added: "2026-03-01",
  collections: [],
  ...over,
});
const picked = (list: Candidate[], b: Before = before()): string | null =>
  follow(list, b)?.id ?? null;

describe("how many a day holds", () => {
  it("is a seventh of the old ones, from 3 to 7, and none under 3", () => {
    const sizes = [0, 2, 3, 20, 28, 35, 49, 177, 50_000].map(setSize);
    expect(sizes).toEqual([0, 0, 3, 3, 4, 5, 7, 7, 7]);
  });

  it("keeps a whole set of others for the next day in any library", () => {
    for (let old = 3; old < 1000; old++) {
      const size = setSize(old);
      const met = size * (awayDays(old, size) + 1);
      expect(old - (met - size)).toBeGreaterThanOrEqual(size);
      expect(awayDays(old, size)).toBeLessThanOrEqual(60);
    }
    // 20 old ones: three a day, each back after six days at the earliest.
    expect(awayDays(20, 3)).toBe(5);
  });
});

describe("the days", () => {
  it("calls a save old more than 30 days after it was added", () => {
    expect(oldUntil("2026-12-21")).toBe("2026-11-20");
    expect(oldOn("2026-11-20")).toBe("2026-12-21");
    expect(daysBetween("2026-11-20", "2026-12-21")).toBe(31);
  });

  it("finds this date in earlier years, and 29 February only where there was one", () => {
    expect(sameDateBefore("2026-12-21", "2024-05-01")).toEqual([
      { day: "2025-12-21", years: 1 },
      { day: "2024-12-21", years: 2 },
    ]);
    expect(sameDateBefore("2028-02-29", "2023-01-01")).toEqual([{ day: "2024-02-29", years: 4 }]);
    expect(sameDateBefore("2026-12-21", "2026-01-01")).toEqual([]);
  });

  it("takes the week the person's calendar shows", () => {
    // Sunday 21 June 2026 starts a week in the United States and ends one in Germany.
    expect(weekOf("2026-06-21", clock)).toEqual({ from: "2026-06-21", to: "2026-06-27" });
    expect(weekOf("2026-06-21", { ...clock, locale: "de-DE" })).toEqual({
      from: "2026-06-15",
      to: "2026-06-21",
    });
  });
});

describe("which one follows", () => {
  it("is the nearest", () => {
    expect(picked([c("a", 0.2), c("b", 0.25)])).toBe("a");
  });

  it("passes over a near-copy and one from the same weeks", () => {
    const list = [c("copy", 0.12), c("same", 0.2, "2026-03-20"), c("next", 0.3)];
    expect(picked(list)).toBe("next");
    // Three weeks apart is enough, either way.
    expect(picked([c("a", 0.2, "2026-03-22"), c("b", 0.3)])).toBe("a");
    expect(picked([c("a", 0.2, "2026-02-08"), c("b", 0.3)])).toBe("a");
  });

  it("is never a third in a row from one collection", () => {
    const list = [c("third", 0.2, "2025-06-01", A), c("other", 0.3, "2025-06-01", B)];
    expect(picked(list, before({ collections: [[A], [A, B]] }))).toBe("other");
    expect(picked(list, before({ collections: [[A], [B]] }))).toBe("third");
    expect(picked(list, before({ collections: [[A]] }))).toBe("third");
  });

  it("gives up the weeks apart first, then the run, never likeness or a copy", () => {
    const run = before({ collections: [[A], [A]] });
    const same = c("same", 0.3, "2026-03-02");
    const third = c("third", 0.2, "2025-06-01", A);
    expect(picked([third, same], run)).toBe("same");
    expect(picked([third], run)).toBe("third");
    expect(picked([c("far", 0.41), c("farther", 0.6)])).toBeNull();
    expect(picked([c("copy", 0.05)])).toBeNull();
    expect(picked([])).toBeNull();
  });
});

describe("the line", () => {
  const facts = (over: Partial<LineFacts>): LineFacts => ({
    added: "2025-06-10",
    why: null,
    followed: null,
    today: "2026-12-21",
    ...over,
  });
  const line = (over: Partial<LineFacts>) => lineOf(facts(over), clock);
  const look = { by: "look", to: id("x") } as const;

  it("says when it was added, and what it is like while that holds", () => {
    expect(line({})).toBe("From June 2025");
    expect(line({ why: look, followed: { place: "last" } })).toBe(
      "From June 2025, like the last one",
    );
    // The one it was like is gone.
    expect(line({ why: look })).toBe("From June 2025");
  });

  it("names what stood between when it is like the one before that", () => {
    const followed = { place: "beforeWords", words: "url" } as const;
    expect(line({ why: look, followed })).toBe("From June 2025, like the one before the link");
  });

  it("says the same week only of the last one", () => {
    const why = { by: "week", to: id("x") } as const;
    expect(line({ why, followed: { place: "last" } })).toBe(
      "From June 2025, the same week as the last one",
    );
    expect(line({ why })).toBe("From June 2025");
  });

  it("names the new picture and its day, or its kind when it has no name", () => {
    const why = { by: "new", to: id("x") } as const;
    const start = { name: "The Girls on the Bridge", kind: "image", added: "2026-12-21" } as const;
    expect(line({ why, start })).toBe("From June 2025, like The Girls on the Bridge, added today");
    expect(line({ why, start: { ...start, name: "", kind: "video", added: "2026-12-20" } })).toBe(
      "From June 2025, like a video added yesterday",
    );
    expect(line({ why, start: null })).toBe("From June 2025");
  });

  it("gives the new picture's name apart, for a place too tight for all of it", () => {
    const why = { by: "new", to: id("x") } as const;
    const start = { name: "The Girls on the Bridge", kind: "image", added: "2026-12-21" } as const;
    const named = namedLine(facts({ why, start }), clock);
    expect(named).toEqual({
      before: "From June 2025, like ",
      name: "The Girls on the Bridge",
      after: ", added today",
      without: "From June 2025, like a picture added today",
    });
    expect(namedLine(facts({ why: look, followed: { place: "last" } }), clock)).toBeNull();
  });

  it("says this date years ago only on that date", () => {
    const why = { by: "date", years: 1 } as const;
    expect(line({ added: "2025-12-21", why })).toBe("Added a year ago today");
    expect(line({ added: "2023-12-21", why: { by: "date", years: 3 } })).toBe(
      "Added 3 years ago today",
    );
    // The place was left open past midnight.
    expect(line({ added: "2025-12-21", why, today: "2026-12-22" })).toBe("From December 2025");
  });

  it("counts days, and words the end and the start of a library", () => {
    expect([0, 1, 5].map((n) => ago(`2026-12-${21 - n}`, "2026-12-21"))).toEqual([
      "today",
      "yesterday",
      "5 days ago",
    ]);
    expect(countWord(7)).toBe("Seven");
    expect(endTitle(7)).toBe("Seven from your library");
    expect(endTitle(0)).toBe("Nothing is left of this set");
    expect(tomorrowLine(7)).toBe("Tomorrow there are seven others.");
    expect(tomorrowLine(0)).toBeNull();
    expect(youngLine("2027-01-14", clock)).toBe(
      "Items come back here a month after they were added. The first are ready on January 14, 2027.",
    );
    expect(youngLine("2026-12-28", clock)).toMatch(/ready on December 28\.$/);
    expect(youngLine(null, clock)).toBe("Items come back here a month after they were added.");
  });
});
