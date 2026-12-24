import { expect, test } from "vitest";
import { linksIn } from "./wordLinks.ts";

const found = (text: string) =>
  linksIn(text).map(({ url, from, to }) => [text.slice(from, to), url]);
const same = (url: string) => [url, url];

test("an address in words is one that says so itself", () => {
  expect(found("See https://example.com/a?b=1#c and www.example.org today")).toEqual([
    same("https://example.com/a?b=1#c"),
    ["www.example.org", "https://www.example.org"],
  ]);
  expect(found("notes.md, Mr.Smith, example.com, me@www.example.com, ftp://example.com")).toEqual(
    [],
  );
  expect(found("https:// http://x www. javascript:alert(1)")).toEqual([]);
});

test("what ends the sentence is not in it", () => {
  for (const end of [".", ",", "!", "?", ")", ").", "”", "…", ":"]) {
    expect(found(`(or https://example.com/a${end}`), end).toEqual([same("https://example.com/a")]);
  }
  expect(found("https://example.com/Lamp_(1920).")).toEqual([
    same("https://example.com/Lamp_(1920)"),
  ]);
  expect(found("<https://example.com/a>\nhttps://example.com/b\n")).toEqual([
    same("https://example.com/a"),
    same("https://example.com/b"),
  ]);
});

test("a long run of brackets takes no time", () => {
  const before = performance.now();
  linksIn(`https://example.com/${")(".repeat(20_000)}`);
  expect(performance.now() - before).toBeLessThan(1000);
});
