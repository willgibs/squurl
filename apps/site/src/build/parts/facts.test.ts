import { expect, it } from "vitest";
import choices from "../../content/samples.json" with { type: "json" };
import { fileOf, readFacts } from "./facts.ts";

it("reads what the page shows from the sample library as it is", async () => {
  const facts = await readFacts();
  const [first, second] = facts.sort;
  // The picture that is saved in the first step is the one that is sorted, shelved and placed.
  expect(first?.state.current?.id).toBe(facts.followed.id);
  expect(facts.shelves[0]?.name).toBe(first?.state.current?.offer?.name);
  expect(facts.shelves[0]?.files).not.toContain(fileOf(facts.followed));
  expect(second?.state.left).toBe((first?.state.left ?? 0) - 1);
  // The change an agent made is there twice: as it was, and taken back.
  expect(facts.before[0]?.changes[0]?.undoneAt).toBeUndefined();
  expect(facts.after[0]?.changes[0]?.undoneAt).toBeDefined();
});

it("names every choice that does not fit the set, and where it is made", async () => {
  const unfit = {
    ...choices,
    color: "#ff00ff",
    word: "zeppelin",
    shelves: ["Spaces", "Zeppelins"],
    board: "Zeppelins",
  };
  const said = await readFacts(unfit).then(
    () => "",
    (e: Error) => e.message,
  );
  expect(said).toContain("Look at brand/samples/picks.ts:");
  expect(said).toMatch(/the color #ff00ff finds \d pictures \(home\.color\)/);
  expect(said).toContain('"zeppelin" finds 0 pictures (home.word)');
  expect(said).toContain('there is no collection "Zeppelins" (home.shelves)');
  expect(said).toContain('there is no board "Zeppelins" (home.board, boards)');
});
