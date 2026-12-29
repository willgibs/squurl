import type { Collection } from "@squurl/api/types";
import { expect, test } from "vitest";
import { displayName, placesOfTwins } from "./names.ts";

test("a deep folder's own name stays when its way is cut", () => {
  const name = (text: string) => displayName({ name: text });
  expect(name("Logos / Old / 2019")).toBe("Logos / Old / 2019");
  const [one, two] = ["Drawn", "Final"].map((last) =>
    name(`Posters / Round 2014 / Sent to the printer / ${last}`),
  );
  expect(one).toBe("Posters / Round 2014 / Sent to… / Drawn");
  expect(two).toBe("Posters / Round 2014 / Sent to… / Final");
  const long = name(`Logos / ${"Everything we ever drew for the harbor ".repeat(3)}`);
  expect(long).toMatch(/^Logos \/ Everything we ever drew.*…$/);
  for (const cut of [one, two, long]) expect(cut?.length).toBeLessThanOrEqual(40);
  expect(name("x".repeat(60))).toHaveLength(40);
  expect(name("")).toBe("Untitled");
});

test("only of those called alike is it said where they lie", () => {
  const c = (id: string, name: string, parentId?: string) => ({ id, name, parentId }) as Collection;
  const top = [c("a", "Harbor"), c("b", "Posters"), c("c", "Garden")];
  expect(placesOfTwins([...top, c("d", "Logos", "a")]).size).toBe(0);
  const all = [...top, c("d", "Posters", "a"), c("e", "Logos", "a"), c("f", "Posters", "c")];
  expect([...placesOfTwins(all)]).toEqual([
    ["d", "in Harbor"],
    ["f", "in Garden"],
  ]);
  // Its parent is gone: there is no place to name.
  expect(placesOfTwins([c("b", "Posters"), c("g", "Posters", "gone")]).size).toBe(0);
});
