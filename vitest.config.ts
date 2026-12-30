import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      "apps/workbench/tests/bench/*.test.ts",
      "apps/workbench/tests/helpers/*.test.ts",
      "apps/workbench/tests/snap/*.test.ts",
      "scripts/*.test.ts",
    ],
    // The gate often runs beside several builds; the default 5 s is too tight on a busy machine.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
