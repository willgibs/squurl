import { existsSync } from "node:fs";
import subjects from "@squurl/core-mock/sample-subjects";
import { expect, test } from "vitest";
import { LIFTED, samplesLifted } from "./lifted.ts";

const FILES = new URL("../../../apps/site/src/static/samples/", import.meta.url);

test("every thing the sample core names has its picture, alone and with the others", () => {
  expect(Object.keys(LIFTED).sort()).toEqual(Object.keys(subjects).sort());
  for (const [file, things] of Object.entries(subjects)) {
    for (let set = 1; set < 1 << things.length; set++) {
      const at = things.filter((_, i) => set & (1 << i)).map((s) => s.at);
      const picture = samplesLifted(file, { at });
      expect(picture).toMatch(/^\.\/samples\/lifted\//);
      expect(existsSync(new URL((picture as string).slice(10), FILES)), picture).toBe(true);
    }
  }
  expect(samplesLifted("brand-12", {})).toBeUndefined();
});
