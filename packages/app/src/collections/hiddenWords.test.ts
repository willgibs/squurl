import type { CollectionID } from "@squurl/api/types";
import { expect, test } from "vitest";
import { hidWords, insideWords, stayHiddenWords } from "./hiddenWords.ts";

const c = (name: string) => ({ id: "col_1" as CollectionID, name });
const stay = (items: number, ...names: string[]) => ({ items, collections: names.map(c) });

test("says where it went, and nothing of its items when all go with it", () => {
  expect(hidWords(c("Northlight"), [], { items: 40 })).toBe("Northlight is in Hidden now");
  expect(hidWords(c("Northlight"), [c("Campaign")], { items: 40 })).toBe(
    "Northlight and Campaign inside it are in Hidden now",
  );
  expect(hidWords(c("Northlight"), [c("A"), c("B"), c("C")], { items: 40 })).toBe(
    "Northlight and the 3 collections inside it are in Hidden now",
  );
});

test("says which of its items stay in sight, and where", () => {
  const of = (items: number, s: ReturnType<typeof stay>) =>
    hidWords(c("Northlight"), [], { items, stay: s }).replace("Northlight is in Hidden now. ", "");
  expect(of(40, stay(3, "Posters"))).toBe(
    "3 of its 40 items are also in Posters and stay in sight",
  );
  expect(of(40, stay(1, "Posters"))).toBe(
    "1 of its 40 items is also in Posters and stays in sight",
  );
  expect(of(40, stay(3, "Posters", "Signs"))).toBe(
    "3 of its 40 items are also in Posters or Signs and stay in sight",
  );
  expect(of(40, stay(9, "Posters", "Signs", "Type"))).toBe(
    "9 of its 40 items are also in other collections and stay in sight",
  );
  expect(of(2, stay(2, "Posters"))).toBe("All 2 items are also in Posters and stay in sight");
  expect(of(1, stay(1, "Posters"))).toBe("Its item is also in Posters and stays in sight");
});

test("with others inside, no total is said that no page shows", () => {
  const said = hidWords(c("Northlight"), [c("Campaign")], { items: 28, stay: stay(4, "Posters") });
  expect(said).toBe(
    "Northlight and Campaign inside it are in Hidden now. 4 items in them are also in Posters and stay in sight",
  );
});

test("names the one collection inside, and counts several", () => {
  expect(insideWords([])).toBe("");
  expect(insideWords([c("Campaign")])).toBe("Campaign inside");
  expect(insideWords([c("A"), c("B")])).toBe("2 collections inside");
});

test("a deletion says that hidden ones inside stay hidden, and does not name them", () => {
  expect(stayHiddenWords([])).toBe("");
  expect(stayHiddenWords([c("Northlight")])).toBe("1 collection inside it stays in Hidden");
  expect(stayHiddenWords([c("Northlight"), c("Campaign")])).toBe(
    "2 collections inside it stay in Hidden",
  );
});
