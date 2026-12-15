import { describe, expect, it } from "vitest";
import { cardFace, type GridWords } from "./face.ts";

const words = (always: boolean): GridWords => ({ always, render: () => null });

describe("cardFace", () => {
  it("shows a note's words whatever picture it has, and asks for no image", () => {
    expect(cardFace(words(true), "pic", undefined, true)).toEqual({
      src: undefined,
      words: true,
      layer: true,
    });
    expect(cardFace(words(true), undefined, undefined, true).words).toBe(true);
  });

  it("shows a link's, a file's or a video's words when the host gives no picture", () => {
    expect(cardFace(words(false), undefined, undefined, true)).toEqual({
      src: undefined,
      words: true,
      layer: true,
    });
  });

  it("shows the words when the picture failed, and asks for that address no more", () => {
    expect(cardFace(words(false), "a", "a", true)).toEqual({
      src: undefined,
      words: true,
      layer: true,
    });
  });

  it("asks for a new address once more, with the words under it until it loads", () => {
    expect(cardFace(words(false), "b", "a", true)).toEqual({
      src: "b",
      words: false,
      layer: true,
    });
  });

  it("shows a picture with no words layer when it has one", () => {
    expect(cardFace(words(false), "a", undefined, true)).toEqual({
      src: "a",
      words: false,
      layer: false,
    });
  });

  it("never makes an image or a GIF a words card (the host gives them no words)", () => {
    expect(cardFace(null, undefined, undefined, true)).toEqual({
      src: undefined,
      words: false,
      layer: false,
    });
    expect(cardFace(null, "a", "a", true).words).toBe(false);
    // A failed image is still asked for (a card coming back into view tries again), as before.
    expect(cardFace(null, "a", "a", true).src).toBe("a");
  });

  it("keeps a held card with a picture on its ground, a link with none on its words", () => {
    expect(cardFace(words(false), "a", undefined, false)).toEqual({
      src: undefined,
      words: false,
      layer: false,
    });
    expect(cardFace(words(false), undefined, undefined, false).words).toBe(true);
  });
});
