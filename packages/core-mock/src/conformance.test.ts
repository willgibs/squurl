// The conformance suite against the mock core. The real core runs the same scenarios over stdio
// (packages/api/conformance/run.ts).
import { commands } from "@squurl/api";
import { inProcessAdapter, loadScenarios, runScenario } from "@squurl/api/conformance";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

const scenarios = loadScenarios();
const adapter = inProcessAdapter("mock", () => new MockLibrary({ items: 0 }));

test.each(scenarios.map((s) => [s.name, s] as const))("%s", async (_, scenario) => {
  const result = await runScenario(scenario, adapter);
  expect(result.failures).toEqual([]);
});

test("every command has a scenario", () => {
  const covered = new Set(scenarios.flatMap((s) => s.covers ?? []));
  const called = new Set(scenarios.flatMap((s) => s.steps.map((step) => step.call)));
  for (const c of commands) {
    expect(covered.has(c.name) && called.has(c.name), c.name).toBe(true);
  }
});
