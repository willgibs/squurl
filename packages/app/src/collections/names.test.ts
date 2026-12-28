import { expect, test } from "vitest";
import { displayName } from "./names.ts";

test("a deep folder's own name stays when its way is cut", () => {
  const name = (text: string) => displayName({ name: text });
  expect(name("Logos / Old / 2019")).toBe("Logos / Old / 2019");
  const [one, two] = ["Drawn", "Final"].map((last) =>
    name(`Posters / Round 2014 / Sent to the printer / ${last}`),
  );
  expect(one).toBe("Posters / Round 2014 / Sent to… / Drawn");
  expect(two).toBe("Posters / Round 2014 / Sent to… / Final");
  const long = name(`Logos / ${"Everything we ever drew for the harbor ".repeat(3)}`);
  expect(long).toMatch(/^Logos \/ Everything we ever drew.*…$/);
  for (const cut of [one, two, long]) expect(cut?.length).toBeLessThanOrEqual(40);
  expect(name("x".repeat(60))).toHaveLength(40);
  expect(name("")).toBe("Untitled");
});
