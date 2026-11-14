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
let failed = 0;
for (const scenario of loadScenarios().filter((s) => s.name.includes(filter))) {
  const result = await runScenario(scenario, adapter).catch((error: unknown) => ({
    scenario: scenario.name,
    passed: false,
    failures: [String(error)],
  }));
  console.log(`${result.passed ? "pass" : "FAIL"}  ${result.scenario}`);
  for (const f of result.failures) console.log(`      ${f}`);
  if (!result.passed) failed++;
}
process.exit(failed ? 1 : 0);
