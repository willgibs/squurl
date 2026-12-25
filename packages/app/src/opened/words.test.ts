import type { Move } from "@squurl/api/types";
import { expect, test } from "vitest";
import { allIn, factsOf, fileBlockedWords, fileRefusedWords, outOf, whereWords } from "./words.ts";

const nothing = { other: 0, cloud: 0, cloudFolders: 0, links: 0, packages: 0, unreadable: 0 };
const move = (items: number, here?: number, over: Partial<Move> = {}): Move =>
  ({
    names: ["Smart ring"],
    given: 1,
    from: "collection",
    found: { images: items, videos: 0, pdfs: 0, folders: 1, bytes: 48_000_000 },
    leftOut: nothing,
    progress: { total: items, done: 0, added: 0, there: 0, failed: 0 },
    collection: {
      items,
      ...(here === undefined ? {} : { already: { items: here, hidden: 0, trashed: 0 } }),
    },
    ...over,
  }) as Move;

test("the line says how much there is and what of it is no news", () => {
  expect(factsOf(move(30))).toBe("30 items, 48 MB");
  expect(factsOf(move(30, 0))).toBe("30 items, 48 MB. Not in your library yet");
  expect(factsOf(move(30, 1))).toBe("30 items, 48 MB. 1 of them is in your library already");
  expect(factsOf(move(1_300, 12))).toMatch(/^1,300 items, .*12 of them are in your library/);
  expect(factsOf(move(30, 30))).toMatch(/All of them are in your library already$/);
  expect(factsOf(move(1, 1))).toMatch(/^1 item, .*It is in your library already$/);
  const words = move(2, 0, { found: { ...move(2).found, bytes: 0 } });
  expect(factsOf(words)).toBe("2 items. Not in your library yet");
});

test("what stays out is counted by why", () => {
  expect(outOf(move(3))).toBe("");
  expect(outOf(move(3, 0, { leftOut: { ...nothing, unreadable: 2, other: 1 } }))).toBe(
    "2 more items could not be read. 1 more item is of a kind this Squurl does not know.",
  );
});

test("the question says what of it the collection of its name lacks", () => {
  const asked = (all: number, items: number, shared: number) =>
    whereWords(move(all), [{ id: "col_1" as never, items, shared }]);
  expect(asked(61, 60, 60)).toEqual({
    title: "You have a collection “Smart ring”",
    text: "1 of these 61 items is not in it yet.",
  });
  expect(asked(61, 90, 49).text).toBe("12 of these 61 items are not in it yet.");
  expect(asked(1_300, 40, 1).text).toBe("1,299 of these 1,300 items are not in it yet.");
  expect(asked(30, 24, 0).text).toBe("It holds 24 other items.");
  expect(asked(1, 1, 0).text).toBe("It holds 1 other item.");
  expect(asked(30, 0, 0).text).toBe("It is empty.");
});

test("a collection of its name that has all of it leaves nothing to add", () => {
  const having = (shared: number, all = 30) =>
    allIn({ collection: { items: all, sameName: [{ id: "col_1", items: 99, shared }] } } as never);
  expect(having(30)).toBe("col_1");
  expect(having(29)).toBeUndefined();
  expect(allIn(move(30))).toBeUndefined();
  // It was dropped on one: that another has all of it is not the question.
  const sameName = [
    { id: "col_1", items: 30, shared: 30 },
    { id: "col_2", items: 4, shared: 4 },
  ];
  const two = { collection: { items: 30, sameName } } as never;
  expect(allIn(two, "col_1" as never)).toBe("col_1");
  expect(allIn(two, "col_2" as never)).toBeUndefined();
  expect(allIn(two, "col_3" as never)).toBeUndefined();
});

test("a refusal names the file as its sender did, and holds it to one plain line", () => {
  const title = (path: string) => fileRefusedWords("damaged", [path])?.title;
  expect(title("/Mail/Smart ring.squurl")).toBe("“Smart ring” could not be opened");
  expect(title("/Mail/Smart ring.SQUURL.zip")).toBe("“Smart ring” could not be opened");
  expect(title("/Mail/v1.2 final.squurl")).toBe("“v1.2 final” could not be opened");
  expect(title("/Mail/.squurl")).toBe("This file could not be opened");
  expect(title("/Mail/gnp\u202Egpj.\nring.squurl")).not.toMatch(/[\u202E\n]/);
  expect(title(`/${"a".repeat(5000)}.squurl`)?.length).toBeLessThan(90);
  for (const reason of ["newer_format", "damaged", "not_a_collection", "too_large", "no_room"])
    expect(fileRefusedWords(reason, ["/a.squurl"])).toMatchObject({ can: false });
  expect(fileRefusedWords("home_folder", ["/a"])).toBeNull();
});

test("a file with nothing to see says what became of its items", () => {
  const empty = (unreadable: number) =>
    fileBlockedWords(move(0, 0, { blocked: "nothing_found", leftOut: { ...nothing, unreadable } }));
  expect(empty(0)?.text).toBe("The collection is empty.");
  expect(empty(3)).toMatchObject({
    title: "Nothing to see in “Smart ring”",
    text: "3 items could not be read.",
  });
  expect(fileBlockedWords(move(3, 0))).toBeNull();
});
