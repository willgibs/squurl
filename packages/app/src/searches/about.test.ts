import type { KeptSearch, SearchCondition } from "@squurl/api/types";
import { expect, test } from "vitest";
import { about } from "./about.ts";

const says = (name: string, over: Partial<KeptSearch>) =>
  about(
    { id: "sch_1", name, conditions: [], filter: {}, ...over } as KeptSearch,
    { tags: [{ id: "tag_1", name: "poster" }], collections: [] } as never,
    { now: new Date(Date.UTC(2026, 10, 13)), timeZone: "UTC", locale: "en-US" },
  );
const poster = { type: "tag", id: "tag_1", name: "poster" } as SearchCondition;
const teal = { type: "color", color: 0x128c84, word: "teal" } as SearchCondition;

test("what a search asks for is said beside a name that does not say it", () => {
  expect(says("For the spring card", { conditions: [teal, poster] })).toBe("Teal poster");
  expect(says("Teal", { conditions: [teal, poster] })).toBe("Teal poster");
  expect(says("Teal poster", { conditions: [teal, poster] })).toBeUndefined();
  expect(says("Posters", { conditions: [poster] })).toBeUndefined();
  expect(says("My posters, teal ones", { conditions: [teal, poster] })).toBeUndefined();
  expect(says("東京", { words: "東京" })).toBeUndefined();
  // What a newer Squurl wrote into it cannot be read, so it is not said as if it were all.
  expect(says("Wide", { conditions: [teal], newer: true })).toBeUndefined();
});
