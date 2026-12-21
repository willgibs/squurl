import type { Page } from "@playwright/test";
import { describe, expect, test } from "vitest";
import { still } from "./still.ts";

// `still()` records the pictures in `just ui-snap update`. Its page is a stand-in whose
// screenshots are given: a real browser's paint timing would make the restless case a race.
function pageOf(pictures: (n: number) => string): { page: Page; taken: () => number } {
  let n = 0;
  const page = { screenshot: async () => Buffer.from(pictures(n++)) } as unknown as Page;
  return { page, taken: () => n };
}

describe("still", () => {
  test("gives the picture once two in a row agree", async () => {
    const { page, taken } = pageOf((n) => (n < 3 ? `moving ${n}` : "settled"));
    expect((await still(page, "app-demo--settles light", 1_000)).toString()).toBe("settled");
    expect(taken()).toBe(5);
  });

  test("fails within its time on a page that never holds still, naming the story", async () => {
    const { page, taken } = pageOf((n) => `moving ${n}`);
    const started = Date.now();
    await expect(still(page, "app-demo--restless dark", 200)).rejects.toThrow(
      /^app-demo--restless dark never held still: no two pictures in a row agreed in 0.2 s/,
    );
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(taken()).toBeGreaterThan(2);
  });
});
