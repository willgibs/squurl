import { describe, expect, it } from "vitest";
import { clock, clockOf, playbackKey, repeats, seekTo } from "./playback.ts";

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

describe("repeats", () => {
  it("a clip of up to 15 seconds, and never one of unknown length", () => {
    for (const s of [0.4, 3, 15, 15.4]) expect(repeats(s)).toBe(true);
    for (const s of [16, 3900, 0, Number.NaN, Number.POSITIVE_INFINITY])
      expect(repeats(s)).toBe(false);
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
