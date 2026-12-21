import { describe, expect, it } from "vitest";
import {
  firstScreen,
  GRID_LOADING,
  type GridStatus,
  progressed,
  waitingForRows,
} from "./firstFrame.ts";

const READY: GridStatus = { state: "ready", total: 12, partial: false };
const base = { error: false, mode: "library" as const, libraryReady: true, starting: false };

describe("firstScreen", () => {
  it("waits while the library's first answer or the grid's first page is on its way", () => {
    expect(firstScreen({ ...base, grid: GRID_LOADING })).toBeNull();
    expect(firstScreen({ ...base, grid: GRID_LOADING, starting: true })).toBeNull();
    expect(firstScreen({ ...base, grid: READY, libraryReady: false })).toBeNull();
  });

  it("names the library, the welcome, an error and the collections", () => {
    expect(firstScreen({ ...base, grid: READY })).toBe("library");
    expect(firstScreen({ ...base, grid: READY, starting: true })).toBe("welcome");
    expect(firstScreen({ ...base, grid: GRID_LOADING, error: true })).toBe("error");
    expect(firstScreen({ ...base, grid: GRID_LOADING, mode: "collections" })).toBe("collections");
  });

  it("names the library once the first page is laid out, with later pages still to come", () => {
    const first = progressed(GRID_LOADING, 2000, 50_000);
    expect(first.state).toBe("loading");
    expect(firstScreen({ ...base, grid: first })).toBe("library");
  });
});

describe("progressed", () => {
  it("stays waiting until a row arrives", () => {
    expect(progressed(GRID_LOADING, 0, 50_000)).toBe(GRID_LOADING);
    expect(waitingForRows(GRID_LOADING)).toBe(true);
  });

  it("shows the first page's rows and keeps the same status for the pages after it", () => {
    const first = progressed(GRID_LOADING, 2000, 50_000);
    expect(first).toEqual({ state: "loading", total: 50_000, partial: true });
    expect(waitingForRows(first)).toBe(false);
    expect(progressed(first, 4000, 50_000)).toBe(first);
    expect(progressed(first, 50_000, 50_000)).toEqual({
      state: "ready",
      total: 50_000,
      partial: false,
    });
  });

  it("is ready at once for a view of one page, and for an empty one", () => {
    expect(progressed(GRID_LOADING, 12, 12)).toEqual(READY);
    expect(progressed(GRID_LOADING, 0, 0)).toEqual({ state: "ready", total: 0, partial: false });
  });

  it("loads again when a new view's first page leaves more to come", () => {
    expect(progressed(READY, 2000, 9000)).toEqual({ state: "loading", total: 9000, partial: true });
  });
});
