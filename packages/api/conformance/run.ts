// Runs the conformance suite against the real core, twice:
//   node packages/api/conformance/run.ts --stdio native/.build/debug/squurl [scenario-name-filter]
// first the core-layer scenarios over stdio (`squurl rpc --stdio` alone has only the per-library
// core), then every scenario, service layer included, with the real app-level service over the
// real socket (adapters/socket.ts). The mock plays them too, in Vitest
// (packages/core-mock/src/conformance.test.ts).
// Two rules of a step that cost time when forgotten: its `save` is read after its own `expect`, so
// a saved value is compared in the next step, not this one; and an `await` consumes the event it
// matched, so a second `await` for the same event waits for a newer one.
import { socketAdapter } from "./adapters/socket.ts";
import { stdioAdapter } from "./adapters/stdio.ts";
import {
  type Adapter,
  loadScenarios,
  runScenario,
  type Scenario,
  scenarioLayer,
} from "./runner.ts";

const at = process.argv.indexOf("--stdio");
const command = at >= 0 ? process.argv[at + 1] : undefined;
if (!command) {
  console.error("usage: node packages/api/conformance/run.ts --stdio <path to squurl> [filter]");
  process.exit(2);
}
const filter = process.argv[at + 2] ?? "";
const matching = loadScenarios().filter((s) => s.name.includes(filter));
// mockOnly: neither the Swift core nor its service answers it yet, so it is skipped on both.
const selected = matching.filter((s) => scenarioLayer(s) === "core" && !s.mockOnly);
const skipped = matching.filter((s) => scenarioLayer(s) !== "core");
// A run that plays nothing must not pass (a moved folder or a filter that matches nothing).
if (matching.length === 0) {
  console.error(`no scenario matches ${JSON.stringify(filter)}`);
  process.exit(1);
}
async function play(scenarios: Scenario[], adapter: Adapter): Promise<number> {
  let failed = 0;
  for (const scenario of scenarios) {
    const result = await runScenario(scenario, adapter).catch((error: unknown) => ({
      scenario: scenario.name,
      passed: false,
      failures: [String(error)],
    }));
    console.log(`${result.passed ? "pass" : "FAIL"}  ${adapter.name}  ${result.scenario}`);
    for (const f of result.failures) console.log(`      ${f}`);
    if (!result.passed) failed++;
  }
  return failed;
}

const stdioFailed = await play(selected, stdioAdapter({ command }));
for (const scenario of skipped) {
  console.log(`skip  stdio  ${scenario.name} (needs the ${scenarioLayer(scenario)} layer)`);
}
const coreMockOnly = matching.filter((s) => scenarioLayer(s) === "core" && s.mockOnly);
for (const scenario of coreMockOnly) {
  console.log(`skip  stdio  ${scenario.name} (mockOnly: the Swift core does not answer it yet)`);
}
console.log(
  `stdio: ${selected.length - stdioFailed} of ${selected.length} core scenarios passed; ${skipped.length} service scenarios and ${coreMockOnly.length} mock-only skipped`,
);
const onSocket = matching.filter((s) => !s.mockOnly);
const socketFailed = await play(onSocket, socketAdapter({ command }));
for (const scenario of matching.filter((s) => s.mockOnly)) {
  console.log(
    `skip  socket  ${scenario.name} (mockOnly: the Swift service does not answer it yet)`,
  );
}
console.log(
  `socket: ${onSocket.length - socketFailed} of ${onSocket.length} scenarios passed; ${matching.length - onSocket.length} mock-only skipped`,
);
const failed = stdioFailed + socketFailed;
process.exit(failed ? 1 : 0);
