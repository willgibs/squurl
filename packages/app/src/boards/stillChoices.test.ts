import type { BoardNode, NodeID } from "@squurl/api/types";
import { expect, test } from "vitest";
import { missingInPicture, pictureSize } from "./openWords.ts";
import { frameChoices, pictureSizes } from "./stillChoices.ts";

const id = (n: number) => `nod_${n}` as NodeID;
const frame = (n: number, x: number, y: number, title: string): BoardNode =>
  ({ id: id(n), x, y, w: 400, h: 300, z: n, frame: { title } }) as BoardNode;
const color = (w: number, h: number): BoardNode =>
  ({ id: id(99), x: 0, y: 0, w, h, z: 1, color: { color: "#112233" } }) as BoardNode;

test("frames come from the top left, and one without a title has a number and the board's name", () => {
  const frames = frameChoices(
    [frame(1, 500, 400, ""), frame(2, 500, 0, " Cover "), frame(3, 0, 0, ""), color(9, 9)],
    "Indigo",
  );
  expect(frames.map((f) => [f.id, f.title, f.fileName])).toEqual([
    [id(3), "Frame 1", "Indigo Frame 1"],
    [id(2), "Cover", "Cover"],
    [id(1), "Frame 3", "Indigo Frame 3"],
  ]);
  expect(frameChoices([frame(1, 0, 0, "")], "Indigo")[0]).toMatchObject({
    title: "Frame",
    fileName: "Indigo Frame",
  });
  expect(frameChoices([color(9, 9)], "Indigo")).toEqual([]);
});

test("a size that would come out no larger is not offered", () => {
  const offered = (w: number) =>
    pictureSizes([color(w, 100)], undefined, new Map()).map((s) => [
      s.size,
      s.offered,
      s.still.width,
    ]);
  expect(offered(872)).toEqual([
    [1, true, 1000],
    [2, true, 2000],
    [3, true, 3000],
  ]);
  // 5,300 with its room: twice is past the longest side, and three times is the same picture.
  expect(offered(5000)).toEqual([
    [1, true, 5300],
    [2, true, 8192],
    [3, false, 8192],
  ]);
  expect(offered(20_000).map(([, on]) => on)).toEqual([true, false, false]);
  expect(pictureSizes([], undefined, new Map())).toEqual([]);
});

test("what is said under it", () => {
  expect(pictureSize(4112, 2272)).toBe("PNG, 4,112 × 2,272");
  expect(missingInPicture(1)).toBe("1 file is missing");
  expect(missingInPicture(12)).toBe("12 files are missing");
});
