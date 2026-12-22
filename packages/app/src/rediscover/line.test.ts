import type { NamedLine } from "@squurl/data";
import { expect, it } from "vitest";
import { fitLine } from "./line.ts";

const line = (name: string): NamedLine => ({
  before: "From May 2025, like ",
  name,
  after: ", added today",
  without: "From May 2025, like a picture added today",
});
/** Every letter one wide: `room` is then the letters the line may have. */
const fit = (name: string, forName: number) =>
  fitLine(
    line(name),
    "From May 2025, like ".length + forName + ", added today".length,
    (t) => [...t].length,
  );
const PALACE = "Capriccio: A Palace with a Courtyard, with Figures and Boats";

it("says all of it where it fits", () => {
  expect(fit("Bottle (Kendi)", 14)).toBe("From May 2025, like Bottle (Kendi), added today");
});

it("shortens the name alone, at a word's end and never after a comma or a bracket", () => {
  expect(fit(PALACE, 38)).toBe(
    "From May 2025, like Capriccio: A Palace with a Courtyard…, added today",
  );
  expect(fit(PALACE, 24)).toBe("From May 2025, like Capriccio: A Palace…, added today");
  expect(fit(PALACE, 14)).toBe("From May 2025, like Capriccio: A…, added today");
  expect(fit("Large Jar (Kendi) from Annam", 13)).toBe(
    "From May 2025, like Large Jar…, added today",
  );
});

it("cuts inside a word where the name is one long word", () => {
  expect(fit("screenshot_2025_05_01_checkout", 20)).toBe(
    "From May 2025, like screenshot_2025_05_…, added today",
  );
});

it("does without a name of which too little would be left", () => {
  expect(fit(PALACE, 8)).toBe("From May 2025, like a picture added today");
  expect(fit("A Palace", 7)).toBe("From May 2025, like a picture added today");
  expect(fit(PALACE, 0)).toBe("From May 2025, like a picture added today");
});
