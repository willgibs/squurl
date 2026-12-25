import type { Item } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { frameNames } from "./keptFrame.ts";

const item = (more: Partial<Item>) => ({ kind: "video", ...more }) as Item;

describe("what a kept frame is called", () => {
  it("is the video's name and the moment, in its file without a colon", () => {
    expect(frameNames(item({ title: "Radio, tuning", fileName: "radio.v2.mp4" }), 1.25)).toEqual({
      title: "Radio, tuning, 0:01.25",
      fileName: "radio.v2 0.01.25",
    });
  });
  it("is the file's name where the video has no title", () => {
    expect(frameNames(item({ fileName: "menu.mov" }), 3700).title).toMatch(/^menu.*, 1:01:40\.00$/);
  });
});
