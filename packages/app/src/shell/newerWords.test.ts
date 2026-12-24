import { expect, it } from "vitest";
import { newerWords } from "./newerWords.ts";

const title = (...names: string[]) => newerWords({ names, others: false }).title;

it("names the collection as its sender did, without the file's endings", () => {
  expect(newerWords({ names: ["Smart ring.squurl"], others: false })).toEqual({
    title: "“Smart ring” was made by a newer Squurl",
    text: "Update Squurl to open it. Nothing was added to your library.",
  });
  expect(title("Smart ring.SQUURL.zip")).toBe("“Smart ring” was made by a newer Squurl");
  expect(title("Smart ring.zip")).toBe("“Smart ring” was made by a newer Squurl");
  expect(title("v1.2 final.squurl")).toBe("“v1.2 final” was made by a newer Squurl");
});

it("holds a stranger's name to one plain line", () => {
  expect(title("gnp\u202Egpj.\nring.squurl")).toBe("“gnpgpj. ring” was made by a newer Squurl");
  expect(title(".squurl")).toBe("This file was made by a newer Squurl");
  expect(title(`${"a".repeat(5000)}.squurl`).length).toBeLessThan(400);
});

it("counts several, and says nothing untrue when others were saved", () => {
  expect(newerWords({ names: ["a.squurl", "b.squurl"], others: true })).toEqual({
    title: "2 collections were made by a newer Squurl",
    text: "Update Squurl to open them.",
  });
});
