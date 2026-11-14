// Runs every scenario against the real core over stdio:
//   node packages/api/conformance/run.ts --stdio native/.build/debug/squurl [scenario-name-filter]
// The mock core runs the same scenarios in Vitest (packages/core-mock/src/conformance.test.ts).
import { stdioAdapter } from "./adapters/stdio.ts";
import { loadScenarios, runScenario } from "./runner.ts";

const at = process.argv.indexOf("--stdio");
const command = at >= 0 ? process.argv[at + 1] : undefined;
if (!command) {
  console.error("usage: node packages/api/conformance/run.ts --stdio <path to squurl> [filter]");
  process.exit(2);
}
const filter = process.argv[at + 2] ?? "";
const adapter = stdioAdapter({ command });
const selected = loadScenarios().filter((s) => s.name.includes(filter));
// A run that plays nothing must not pass (a moved folder or a filter that matches nothing).
if (selected.length === 0) {
  console.error(`no scenario matches ${JSON.stringify(filter)}`);
  process.exit(1);
}
let failed = 0;
for (const scenario of selected) {
  const result = await runScenario(scenario, adapter).catch((error: unknown) => ({
    scenario: scenario.name,
    passed: false,
    failures: [String(error)],
  }));
  console.log(`${result.passed ? "pass" : "FAIL"}  ${result.scenario}`);
  for (const f of result.failures) console.log(`      ${f}`);
  if (!result.passed) failed++;
}
console.log(`${selected.length - failed} of ${selected.length} scenarios passed`);
process.exit(failed ? 1 : 0);
