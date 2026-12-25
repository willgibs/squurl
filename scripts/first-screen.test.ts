import { expect, it } from "vitest";
import { growth } from "../apps/mac-ui/first-screen.ts";

// 1,000 characters of code weigh about 190 bytes.
const main = {
  size: 200_000,
  modules: { "react-dom.js": 300_000, "Shell.tsx": 90_000, "Rail.tsx": 10_000 },
};
const after = (size: number, modules: Record<string, number>) => ({
  size,
  modules: { ...main.modules, ...modules },
});

it("says nothing while nothing grew by more than half a KB", () => {
  expect(growth(main, main)).toBeNull();
  expect(growth(main, after(200_500, { "Shell.tsx": 92_000 }))).toBeNull();
  // Less is not worth a notice either.
  expect(growth(main, after(190_000, { "Shell.tsx": 70_000 }))).toBeNull();
});

it("names what grew, the largest first, and what came and went", () => {
  const { "Rail.tsx": _, ...rest } = main.modules;
  const now = { size: 201_300, modules: { ...rest, "Shell.tsx": 95_000, "New.tsx": 11_000 } };
  expect(growth(main, now)).toBe(
    "The first screen loads 201.3 KB, +1.3 against main. By module, about: New.tsx +2.1, Shell.tsx +0.9, Rail.tsx −1.9.",
  );
});

it("speaks up for one module that grew while others made room for it", () => {
  const said = growth(main, after(200_000, { "Shell.tsx": 85_000, "Rail.tsx": 15_000 }));
  expect(said).toContain("+0.0 against main");
  expect(said).toContain("Rail.tsx +0.9");
});

it("counts the rest where many changed", () => {
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`m${i}.ts`, 1000]));
  expect(growth(main, after(203_000, many))).toMatch(/, and 4 more\.$/);
});
