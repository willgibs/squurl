// Runs the core-layer scenarios against the real core over stdio:
//   node packages/api/conformance/run.ts --stdio native/.build/debug/squurl [scenario-name-filter]
// `squurl rpc --stdio` has only the per-library core, so service-layer scenarios (clients, Inbox,
// pairing states, host session options) are skipped and listed; they run against the mock in
// Vitest (packages/core-mock/src/conformance.test.ts) and against the socket once it exists.
import { stdioAdapter } from "./adapters/stdio.ts";
import { loadScenarios, runScenario, scenarioLayer } from "./runner.ts";

const at = process.argv.indexOf("--stdio");
const command = at >= 0 ? process.argv[at + 1] : undefined;
if (!command) {
  console.error("usage: node packages/api/conformance/run.ts --stdio <path to squurl> [filter]");
  process.exit(2);
}
const filter = process.argv[at + 2] ?? "";
const adapter = stdioAdapter({ command });
const matching = loadScenarios().filter((s) => s.name.includes(filter));
const selected = matching.filter((s) => scenarioLayer(s) === "core");
const skipped = matching.filter((s) => scenarioLayer(s) !== "core");
// A run that plays nothing must not pass (a moved folder or a filter that matches nothing).
if (selected.length === 0) {
  console.error(`no core-layer scenario matches ${JSON.stringify(filter)}`);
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
for (const scenario of skipped) {
  console.log(`skip  ${scenario.name} (needs the ${scenarioLayer(scenario)} layer)`);
}
console.log(
  `${selected.length - failed} of ${selected.length} core scenarios passed; ${skipped.length} service scenarios skipped`,
);
process.exit(failed ? 1 : 0);
