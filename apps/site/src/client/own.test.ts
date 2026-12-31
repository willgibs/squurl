import { expect, test } from "vitest";
import { MOST, ownOf } from "./own.ts";

const file = (name: string, type: string, lastModified = 0) =>
  new File(["x"], name, { type, lastModified });

test("of many pictures the newest are taken, and how many there were is known", () => {
  const files = Array.from({ length: MOST + 20 }, (_, i) => file(`${i}.png`, "image/png", i));
  const own = ownOf(files, "Studio");
  expect(own?.of).toBe(MOST + 20);
  expect(own?.files).toHaveLength(MOST);
  expect(own?.files[0]?.name).toBe(`${MOST + 19}.png`);
});

test("what is no picture is left out, and nothing is no library", () => {
  const files = [file("notes.txt", "text/plain"), file("a.HEIC", ""), file("b.jpg", "image/jpeg")];
  expect(ownOf(files, "Studio")?.files.map((f) => f.name)).toEqual(["a.HEIC", "b.jpg"]);
  expect(ownOf([file("notes.txt", "text/plain")], "Studio")).toBeNull();
});
