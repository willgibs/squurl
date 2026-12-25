import { expect, test } from "vitest";
import { between, camera, letGo, pinched, reach, wallShows, zoomOn } from "./zoom.ts";

const WALL = { x: 700, y: 400, w: 12, h: 9 };
const CARD = { x: 300, y: 120, w: 240, h: 180 };
const z = zoomOn(WALL, CARD);

test("the ends are the ends", () => {
  expect(z.times).toBeCloseTo(20);
  expect(reach(z.times, 0)).toBe(0);
  expect(reach(z.times, 1)).toBe(1);
  expect(camera(z, 0)).toEqual({ k: 1, dx: 0, dy: 0 });
  expect(between(WALL, CARD, 1)).toEqual(CARD);
});

test("the wall round the thing and the thing's own card are one picture all the way", () => {
  for (const p of [0, 0.1, 0.35, 0.5, 0.8, 1]) {
    const u = reach(z.times, p);
    const { k, dx, dy } = camera(z, u);
    const card = between(WALL, CARD, u);
    expect(WALL.x * k + dx).toBeCloseTo(card.x, 6);
    expect(WALL.y * k + dy).toBeCloseTo(card.y, 6);
    expect(WALL.w * k).toBeCloseTo(card.w, 6);
  }
});

test("a pinch keeps what is under it under the fingers, there and back", () => {
  const half = pinched(z, 1, 0.5);
  const card = between(WALL, CARD, reach(z.times, half));
  expect(card.w / CARD.w).toBeCloseTo(0.5);
  expect(pinched(z, half, 2)).toBeCloseTo(1);
  expect(pinched(z, 1, 9)).toBe(1);
  expect(pinched(z, 0, 0)).toBe(0);
});

test("a small part of the way is meant, and less than that goes back", () => {
  expect(letGo(0.9, 0, 1, 0.9)).toBe(1);
  expect(letGo(0.75, 0, 1, 0.9)).toBe(0);
  expect(letGo(0.9, -2, 1, 0.9)).toBe(0);
  expect(letGo(0.05, 0, 0, 1.1)).toBe(0);
  expect(letGo(0.3, 0, 0, 1.1)).toBe(1);
  // One notch of a wheel, which among fifty thousand is hardly any of the way.
  expect(letGo(0.1, 0, 0, 1.65)).toBe(1);
  expect(letGo(0.9, 0, 1, 1 / 1.65)).toBe(0);
  // Pinched far enough, but on its way back when it was let go of.
  expect(letGo(0.1, -1, 0, 1.4)).toBe(0);
});

test("the wall is whole while the cards are small and gone when they stand", () => {
  expect(wallShows(0)).toBe(1);
  expect(wallShows(0.6)).toBe(1);
  expect(wallShows(1)).toBe(0);
});
