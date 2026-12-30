import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const folder = new URL("../../baselines/", import.meta.url);

test("no two stories have the same picture", () => {
  const seen = new Map<string, string>();
  const twins: string[] = [];
  for (const file of readdirSync(folder).filter((f) => f.endsWith("--full.png"))) {
    const [story, name, scheme] = file.split("--");
    const picture = readFileSync(new URL(file, folder));
    const key = `${scheme} ${createHash("sha256").update(picture).digest("hex")}`;
    const first = seen.get(key);
    if (first) twins.push(`${first} and ${story}--${name}, ${scheme}`);
    else seen.set(key, `${story}--${name}`);
  }
  // One of the two does not show what it is named for, or is not needed: tag it `no-snap` if a test
  // opens it, and remove its baselines.
  expect(twins).toEqual([]);
});
