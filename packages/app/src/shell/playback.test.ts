import { describe, expect, it } from "vitest";
import {
  clock,
  clockOf,
  frameOf,
  lengthOf,
  looksClosely,
  moment,
  nextSpeed,
  playbackKey,
  repeats,
  type Speed,
  seekTo,
  toMillisecond,
} from "./playback.ts";

const key = (
  k: string,
  mods: Partial<Record<"shiftKey" | "metaKey" | "ctrlKey" | "altKey", boolean>> = {},
) => ({
  key: k,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...mods,
});

describe("clock", () => {
  it("reads m:ss under an hour", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(4.9)).toBe("0:04");
    expect(clock(42)).toBe("0:42");
    expect(clock(728)).toBe("12:08");
    expect(clock(3599.9)).toBe("59:59");
  });
  it("reads h:mm:ss from an hour", () => {
    expect(clock(3600)).toBe("1:00:00");
    expect(clock(4360)).toBe("1:12:40");
    expect(clock(8045)).toBe("2:14:05");
  });
  it("reads an unknown or broken time as 0:00", () => {
    expect(clock(Number.NaN)).toBe("0:00");
    expect(clock(Number.POSITIVE_INFINITY)).toBe("0:00");
    expect(clock(-3)).toBe("0:00");
    expect(clock(400_000)).toBe("111:06:40");
  });
  it("names a place in a length", () => {
    expect(clockOf(2892, 8045)).toBe("48:12 of 2:14:05");
  });
});

describe("a moment and a frame in words", () => {
  it("reads to the hundredth, and never one that has not come", () => {
    expect(moment(1.25)).toBe("0:01.25");
    expect(moment(30 / 24)).toBe("0:01.25");
    expect(moment(0.29)).toBe("0:00.29");
    expect(moment(59.999)).toBe("0:59.99");
    expect(moment(3661.5)).toBe("1:01:01.50");
    expect(moment(Number.NaN)).toBe("0:00.00");
  });
  it("counts from 1", () => {
    expect(frameOf(0, 1)).toBe("Frame 1 of 1");
    expect(frameOf(34_848, 56_448)).toBe("Frame 34,849 of 56,448");
  });
  it("says how long a stretch is", () => {
    expect(lengthOf(23, 23 / 24)).toBe("23 frames, 0.96 s");
    expect(lengthOf(1, 0.04)).toBe("1 frame, 0.04 s");
  });
});

describe("the speeds", () => {
  it("come one after another: a quarter, a half, and as it is", () => {
    const all: Speed[] = [1];
    for (let i = 0; i < 3; i++) all.push(nextSpeed(all[i] as Speed));
    expect(all).toEqual([1, 0.25, 0.5, 1]);
  });
});

describe("repeats", () => {
  it("a clip of up to 15 seconds, and never one of unknown length", () => {
    for (const s of [0.4, 3, 15, 15.4]) expect(repeats(s)).toBe(true);
    for (const s of [16, 3900, 0, Number.NaN, Number.POSITIVE_INFINITY])
      expect(repeats(s)).toBe(false);
  });
});

describe("a moment as it is stored", () => {
  it("is never before the frame it names, and what is written already stays", () => {
    // The 33rd of 24 a second, the 32nd of 30, and one that a binary fraction puts just over.
    expect(toMillisecond(32 / 24)).toBe(1.334);
    expect(toMillisecond(37 / 30)).toBe(1.234);
    for (const s of [0, 1.1, 1.25, 2.4, 4.35, 3599.999]) expect(toMillisecond(s)).toBe(s);
  });
});

describe("the keys that look closely", () => {
  it("go a frame back and on, play slowly and set the ends of a stretch, in both kinds", () => {
    for (const kind of ["video", "animated"] as const) {
      expect(playbackKey(key(","), kind)).toEqual({ act: "step", by: -1 });
      expect(playbackKey(key("."), kind)).toEqual({ act: "step", by: 1 });
      expect(playbackKey(key("s"), kind)).toEqual({ act: "slow" });
      expect(playbackKey(key("f"), kind)).toEqual({ act: "keep" });
      for (const k of ["[", "i", "I"])
        expect(playbackKey(key(k), kind)).toEqual({ act: "end", which: "from" });
      for (const k of ["]", "o"])
        expect(playbackKey(key(k), kind)).toEqual({ act: "end", which: "to" });
    }
  });
  it("find the brackets by their place where a keyboard has other letters there", () => {
    expect(playbackKey({ ...key("ü"), code: "BracketLeft" }, "video")).toEqual({
      act: "end",
      which: "from",
    });
  });
  it("leave Settings, Find, the Inspector and the sidebar their keys", () => {
    for (const [k, mods] of [
      [",", { metaKey: true }],
      ["i", { metaKey: true }],
      ["f", { metaKey: true }],
      ["s", { metaKey: true, ctrlKey: true }],
      ["[", { altKey: true }],
    ] as const)
      expect(playbackKey(key(k, mods), "video")).toBeNull();
  });
  it("keep the controls away only while a frame is looked at", () => {
    const quiet = [",", ".", "s", "f", "p", "[", "m", "x"].map((k) =>
      looksClosely(key(k), "video"),
    );
    expect(quiet).toEqual([true, true, true, true, false, false, false, false]);
  });
});

describe("playbackKey", () => {
  it("maps P, M and Shift-arrows on a video", () => {
    expect(playbackKey(key("p"), "video")).toEqual({ act: "toggle" });
    expect(playbackKey(key("P", { shiftKey: true }), "video")).toEqual({ act: "toggle" });
    expect(playbackKey(key("m"), "video")).toEqual({ act: "sound" });
    expect(playbackKey(key("ArrowLeft", { shiftKey: true }), "video")).toEqual({
      act: "seek",
      by: -5,
    });
    expect(playbackKey(key("ArrowRight", { shiftKey: true }), "video")).toEqual({
      act: "seek",
      by: 5,
    });
  });
  it("leaves the plain arrows, Space and modified keys to the view", () => {
    for (const k of ["ArrowLeft", "ArrowRight", " ", "Escape", "j", "k"])
      expect(playbackKey(key(k), "video")).toBeNull();
    expect(playbackKey(key("p", { metaKey: true }), "video")).toBeNull();
    expect(playbackKey(key("m", { ctrlKey: true }), "video")).toBeNull();
    expect(playbackKey(key("ArrowLeft", { shiftKey: true, altKey: true }), "video")).toBeNull();
  });
  it("gives an animated picture only P", () => {
    expect(playbackKey(key("p"), "animated")).toEqual({ act: "toggle" });
    expect(playbackKey(key("m"), "animated")).toBeNull();
    expect(playbackKey(key("ArrowRight", { shiftKey: true }), "animated")).toBeNull();
  });
});

describe("seekTo", () => {
  it("stays inside the video", () => {
    expect(seekTo(2, -5, 4)).toBe(0);
    expect(seekTo(2, 5, 4)).toBe(4);
    expect(seekTo(10, 5, 60)).toBe(15);
    expect(seekTo(10, 5, Number.NaN)).toBe(0);
    expect(seekTo(10, 5, 0)).toBe(0);
    expect(seekTo(10, 5, Number.POSITIVE_INFINITY)).toBe(15);
    expect(seekTo(2, -5, Number.POSITIVE_INFINITY)).toBe(0);
    expect(seekTo(360_000, 5, 400_000)).toBe(360_005);
  });
});
