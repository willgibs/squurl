// The spike's one command: `pnpm spike [samplesPerType]`. Runs every check in order and stops at the first failure.
import { execFileSync } from "node:child_process";
import { ROOT } from "./harness.ts";

const samples = process.argv[2] ?? "100";
const steps: [string, string, string[]][] = [
  ["drift check (no Swift needed)", "tsx", ["gen/main.ts", "--check"]],
  ["TypeScript: generated types == z.infer", "tsc", ["-p", "tsconfig.json"]],
  ["round trip: Zod -> Swift -> Zod", "tsx", ["test/roundtrip.ts", samples]],
  ["invalid payloads fail cleanly on both sides", "tsx", ["test/invalid.ts"]],
];

for (const [label, cmd, args] of steps) {
  console.log(`\n== ${label}`);
  const t0 = performance.now();
  try {
    execFileSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
  } catch {
    console.log(`\nFAILED: ${label}`);
    process.exit(1);
  }
  console.log(`(${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}
console.log("\nALL CHECKS PASSED");
