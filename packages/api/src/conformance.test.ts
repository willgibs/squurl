// biome-ignore-all lint/suspicious/noTemplateCurlyInString: scenario variables are spelled ${name}.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  interpolate,
  loadScenarios,
  match,
  requiredLayer,
  scenarioLayer,
} from "../conformance/index.ts";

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
  expect(match({ b: { d: 1, c: 2 }, a: 1 }, { $eq: { a: 1, b: { c: 2, d: 1 } } })).toEqual([]);
  expect(match({ b: 1, a: 1 }, { $eq: { a: 1, b: 2 } })).toHaveLength(1);
  expect(match([2, 1], { $eq: [1, 2] })).toHaveLength(1);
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

test("a scenario that needs the service layer says so", () => {
  for (const s of loadScenarios()) {
    if (requiredLayer(s) === "service") expect(scenarioLayer(s), s.name).toBe("service");
  }
  // The real core over stdio still has most of the suite.
  const core = loadScenarios().filter((s) => scenarioLayer(s) === "core");
  expect(core.length).toBeGreaterThanOrEqual(16);
});

test("scenarios load and are about a dozen", () => {
  const scenarios = loadScenarios();
  expect(scenarios.length).toBeGreaterThanOrEqual(12);
  expect(new Set(scenarios.map((s) => s.name)).size).toBe(scenarios.length);
});

test("a step that names two actions is refused when it loads", () => {
  const dir = mkdtempSync(join(tmpdir(), "squurl-scenarios-"));
  try {
    const twice = "name: twice\nsteps:\n  - disconnect: x\n    call: items.query\n";
    writeFileSync(join(dir, "twice.yaml"), twice);
    expect(() => loadScenarios(dir)).toThrow(
      /exactly one of call, await, disconnect, connect, queue or advanceDays/,
    );
    writeFileSync(join(dir, "twice.yaml"), "name: none\nsteps:\n  - note: nothing\n");
    expect(() => loadScenarios(dir)).toThrow(/exactly one/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("connect and later are checked when a scenario loads", () => {
  const dir = mkdtempSync(join(tmpdir(), "squurl-scenarios-"));
  const later = "clients:\n  late: { kind: agent, state: pending, later: true }\n";
  const write = (body: string) => writeFileSync(join(dir, "s.yaml"), `name: s\n${body}`);
  try {
    write(`${later}steps:\n  - connect: lat\n`);
    expect(() => loadScenarios(dir)).toThrow(/connects lat, not a later client/);
    write(`${later}steps:\n  - call: clients.list\n`);
    expect(() => loadScenarios(dir)).toThrow(/must connect exactly once/);
    write("clients:\n  late: { kind: agent, later: true }\nsteps:\n  - connect: late\n");
    expect(() => loadScenarios(dir)).toThrow(/later needs state unpaired or pending/);
    write(`${later}steps:\n  - connect: late\n`);
    expect(loadScenarios(dir)).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
