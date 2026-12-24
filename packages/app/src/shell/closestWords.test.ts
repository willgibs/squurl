import { expect, test } from "vitest";
import { closestLine } from "./closestWords.ts";

const answer = (words: number, most: number, missing: string[] = [], colors: string[] = []) => ({
  words,
  most,
  missing,
  colors,
});

test("an answer says which words were read as colors", () => {
  expect(closestLine(answer(2, 2, [], ["orange"]), false)).toBe("“Orange” is read as a color.");
  expect(closestLine(answer(2, 2, [], ["black", "white"]), true)).toBe(
    "“Black” and “white” are read as colors.",
  );
  expect(closestLine(answer(1, 1), false)).toBe("Nothing has exactly this word.");
  expect(closestLine(answer(3, 3), true)).toBe("Nothing here has exactly these words.");
});

test("a near miss says what is missing, or that nothing has all the words", () => {
  expect(closestLine(answer(2, 1, ["login"]), false)).toBe(
    "Nothing mentions “login”. These come closest.",
  );
  expect(closestLine(answer(3, 1, ["sans", "typography"]), true)).toBe(
    "Nothing here mentions “sans” or “typography”. These come closest.",
  );
  expect(closestLine(answer(2, 1, [], ["green"]), false)).toBe(
    "Nothing has both words. These come closest.",
  );
  expect(closestLine(answer(5, 2, ["a1", "b2", "c3"]), false)).toBe(
    "Nothing has all the words. These come closest.",
  );
});

test("a long word is cut where it is quoted", () => {
  const word = "Donaudampfschifffahrtsgesellschaft";
  expect(closestLine(answer(2, 1, [word]), false)).toBe(
    "Nothing mentions “Donaudampfschifffahrtsg…”. These come closest.",
  );
});
