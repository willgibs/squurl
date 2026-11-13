// biome-ignore-all lint/suspicious/noTemplateCurlyInString: scenario variables are spelled ${name}.
import { expect, test } from "vitest";
import { interpolate, loadScenarios, match } from "../conformance/index.ts";

test("patterns match subsets, arrays exactly, and operators", () => {
  expect(match({ a: 1, b: 2 }, { a: 1 })).toEqual([]);
  expect(match({ a: 1 }, { a: 2 })).toEqual(["$.a: expected 2, got 1"]);
  expect(match([1, 2], [1])).toHaveLength(1);
  expect(match({ a: undefined }, { a: { $absent: true } })).toEqual([]);
  expect(match([{ x: 1 }, { x: 2 }], { $contains: { x: 2 } })).toEqual([]);
  expect(match("s", { $type: "number" })).toHaveLength(1);
  expect(match([1, 2, 3], { $len: 3 })).toEqual([]);
  expect(match(5, { $gte: 6 })).toHaveLength(1);
  expect(match({ a: 1, b: 2 }, { $eq: { a: 1 } })).toHaveLength(1);
});

test("variables keep their type and $repeat expands", () => {
  const vars = { n: 3, id: "itm_x", o: { p: 1 } };
  expect(interpolate({ a: "${n}", b: "x${id}", c: "${o.p}" }, vars)).toEqual({
    a: 3,
    b: "xitm_x",
    c: 1,
  });
  expect(interpolate({ $repeat: 2, each: { t: "n${i}" } }, vars)).toEqual([
    { t: "n0" },
    { t: "n1" },
  ]);
  expect(() => interpolate("${missing}", vars)).toThrow(/unknown variable/);
});

test("scenarios load and are about a dozen", () => {
  const scenarios = loadScenarios();
  expect(scenarios.length).toBeGreaterThanOrEqual(12);
  expect(new Set(scenarios.map((s) => s.name)).size).toBe(scenarios.length);
});
