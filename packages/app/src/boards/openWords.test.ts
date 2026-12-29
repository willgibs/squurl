import { expect, test } from "vitest";
import {
  includesHidden,
  makingMovie,
  movieSize,
  movieTime,
  movieTooLong,
  outsideFrames,
  standStill,
} from "./openWords.ts";

test("a movie says how long it is as a person would", () => {
  expect([0.2, 1, 41.4, 60, 85, 180].map(movieTime)).toEqual([
    "1 second",
    "1 second",
    "41 seconds",
    "1 min",
    "1 min 25 s",
    "3 min",
  ]);
});

test("about how large it is comes in steps nobody mistakes for a promise", () => {
  expect(movieSize(8, 100_000)).toBe("MP4, 8 seconds, about 1 MB");
  expect(movieSize(41, 8_400_000)).toBe("MP4, 41 seconds, about 8 MB");
  expect(movieSize(85, 33_600_000)).toBe("MP4, 1 min 25 s, about 35 MB");
});

test("how far it is never says it is done before it is", () => {
  expect(makingMovie(null)).toBe("Making the movie…");
  expect(makingMovie({ done: 0, of: 0 })).toBe("Making the movie…");
  expect(makingMovie({ done: 10, of: 40 })).toBe("Making the movie, 25%");
  expect(makingMovie({ done: 40, of: 40 })).toBe("Making the movie, 99%");
});

test("one that is a moment too long is not said to be as long as it may be", () => {
  expect(movieTooLong(180.2, 180)).toBe(
    "A movie has 3 minutes at most, and this one would have 3 min 1 s.",
  );
});

test("one and several are told apart", () => {
  expect(standStill(1)).toBe("1 item cannot be played and stands still");
  expect(standStill(3)).toBe("3 items cannot be played and stand still");
  expect(outsideFrames(1, "movie")).toBe("1 thing outside the frames is not in the\u00a0movie.");
  expect(outsideFrames(3, "PDF")).toBe("3 things outside the frames are not in the\u00a0PDF.");
  expect(includesHidden(1)).toBe("Includes 1 hidden item");
  expect(includesHidden(2)).toBe("Includes 2 hidden items");
});
